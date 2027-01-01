import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../context/AuthContext';
import { Referrer, ReferralCommission } from '../types';
import {
  Users2,
  Copy,
  Check,
  Clock,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  Lock,
} from 'lucide-react';

interface ReferredCompanyRow {
  id: string;
  name: string;
  code: string;
  subscriptionStatus: string;
  createdAt: string;
}

const INPUT_CLASS =
  'w-full px-3.5 py-2.5 min-h-[44px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-3 focus:ring-[#2457D6]/15 transition-all';

export const ReferralPortalView: React.FC = () => {
  const { user, subscription, updateUser } = useAuth();

  const [referrer, setReferrer] = useState<Referrer | null>(null);
  const [commissions, setCommissions] = useState<ReferralCommission[]>([]);
  const [referredCompanies, setReferredCompanies] = useState<ReferredCompanyRow[]>([]);
  const [commissionPercentage, setCommissionPercentage] = useState<number>(30);
  const [monthlyPriceNgn, setMonthlyPriceNgn] = useState<number>(subscription?.proPriceNgn ?? 10000);
  const [annualPriceNgn, setAnnualPriceNgn] = useState<number>(subscription?.annualPriceNgn ?? 100000);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Referrer application form
  const [stoqwiseUsername, setStoqwiseUsername] = useState(user?.username || '');
  const [usernameAvailability, setUsernameAvailability] = useState<{
    status: 'idle' | 'checking' | 'available' | 'taken';
    message?: string;
  }>({ status: 'idle' });
  const [fullLegalName, setFullLegalName] = useState(user?.fullName || '');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [bankName, setBankName] = useState('');
  const [bankAccountName, setBankAccountName] = useState('');
  const [bankAccountNumber, setBankAccountNumber] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const loadReferralDashboard = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const [res, pricingRes] = await Promise.all([
        fetch('/api/referrals/me', {
          headers: {
            'x-user-id': user.id,
            'x-company-id': user.companyId,
          },
        }),
        fetch('/api/subscription/payment-details').catch(() => null),
      ]);
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to load referral portal.');
      }
      setReferrer(data.referrer || null);
      if (data.referrer?.stoqwiseUsername) {
        setStoqwiseUsername(data.referrer.stoqwiseUsername);
      }
      setCommissions(data.commissions || []);
      setReferredCompanies(data.referredCompanies || []);
      if (typeof data.commissionPercentage === 'number') {
        setCommissionPercentage(data.commissionPercentage);
      }
      if (pricingRes && pricingRes.ok) {
        const pricingData = await pricingRes.json().catch(() => null);
        if (pricingData?.paymentDetails) {
          if (typeof pricingData.paymentDetails.proPriceNgn === 'number') {
            setMonthlyPriceNgn(pricingData.paymentDetails.proPriceNgn);
          }
          if (typeof pricingData.paymentDetails.annualPriceNgn === 'number') {
            setAnnualPriceNgn(pricingData.paymentDetails.annualPriceNgn);
          }
        }
      }
    } catch (err: any) {
      setError(err.message || 'Unable to load referral portal.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadReferralDashboard();
  }, [loadReferralDashboard]);

  // Live check for STOQWISE username uniqueness across all referrers
  useEffect(() => {
    if (!user) return;
    const clean = stoqwiseUsername.trim().toLowerCase();
    if (!clean) {
      setUsernameAvailability({ status: 'idle' });
      return;
    }
    if (!/^[a-z0-9_.]{3,30}$/.test(clean)) {
      setUsernameAvailability({
        status: 'taken',
        message: 'Username must be 3–30 characters using only letters, numbers, dots, or underscores.',
      });
      return;
    }

    let active = true;
    setUsernameAvailability({ status: 'checking' });
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/referrals/check-username?username=${encodeURIComponent(clean)}`, {
          headers: {
            'x-user-id': user.id,
            'x-company-id': user.companyId,
          },
        });
        const data = await res.json();
        if (!active) return;
        if (res.ok && data.available) {
          setUsernameAvailability({
            status: 'available',
            message: `@${data.username} is available.`,
          });
        } else {
          setUsernameAvailability({
            status: 'taken',
            message: data.error || 'This STOQWISE username is already taken. Please choose another username.',
          });
        }
      } catch {
        if (active) setUsernameAvailability({ status: 'idle' });
      }
    }, 300);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [stoqwiseUsername, user]);

  const handleApplyReferrer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setApplyError(null);

    const cleanUsername = stoqwiseUsername.trim().toLowerCase();
    if (!/^[a-z0-9_.]{3,30}$/.test(cleanUsername)) {
      setApplyError('Please enter a valid STOQWISE username (3–30 characters using letters, numbers, dots, or underscores).');
      return;
    }

    if (usernameAvailability.status === 'taken') {
      setApplyError(usernameAvailability.message || 'This STOQWISE username is already taken. Please choose another username.');
      return;
    }

    if (!acceptedTerms) {
      setApplyError('Please accept the referral partner terms to submit your application.');
      return;
    }

    setApplying(true);
    try {
      const res = await fetch('/api/referrals/apply', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': user.id,
          'x-company-id': user.companyId,
        },
        body: JSON.stringify({
          stoqwiseUsername: cleanUsername,
          fullLegalName: fullLegalName.trim(),
          phoneNumber: phoneNumber.trim(),
          bankName: bankName.trim(),
          bankAccountName: bankAccountName.trim(),
          bankAccountNumber: bankAccountNumber.trim(),
          acceptedTerms,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        if (res.status === 409) {
          setUsernameAvailability({
            status: 'taken',
            message: data.error || 'This STOQWISE username is already taken. Please choose another username.',
          });
        }
        throw new Error(data.error || 'Failed to submit referral application.');
      }
      setReferrer(data.referrer);
      if (!user.username && data.referrer?.stoqwiseUsername) {
        updateUser({ ...user, username: data.referrer.stoqwiseUsername });
      }
    } catch (err: any) {
      setApplyError(err.message || 'Unable to submit application.');
    } finally {
      setApplying(false);
    }
  };

  const copyValue = (key: string, val: string) => {
    navigator.clipboard?.writeText(val).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const shareLink =
    referrer?.referralCode && typeof window !== 'undefined'
      ? `${window.location.origin}/register?ref=${encodeURIComponent(referrer.referralCode)}`
      : '';

  const totalEarned = commissions.reduce((s, c) => s + Number(c.commissionAmountNgn || 0), 0);
  const totalPaid = commissions
    .filter((c) => c.status === 'paid')
    .reduce((s, c) => s + Number(c.amountPaidNgn ?? c.commissionAmountNgn ?? 0), 0);
  const totalUnpaid = commissions
    .filter((c) => c.status === 'not_paid')
    .reduce((s, c) => s + Number(c.commissionAmountNgn || 0), 0);

  return (
    <div className="space-y-6 pb-8">
      {/* Architectural Navy Header */}
      <div className="rounded-3xl bg-stoq-navy-mesh text-white p-6 sm:p-8 shadow-lg shadow-[#101C36]/15 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="space-y-2 max-w-2xl">
          <p className="text-xs font-bold uppercase tracking-wider text-[#FF922E] flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-[#FF922E]" />
            <span>STOQWISE Referral Partner Program</span>
          </p>
          <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
            Refer Transport Companies &amp; Earn {commissionPercentage}%
          </h1>
          <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
            Optional partner program for registered STOQWISE users. Earn {commissionPercentage}% on every approved STOQWISE Pro payment and monthly renewal from companies you introduce.
          </p>
        </div>

        <div className="rounded-2xl bg-white/[0.07] border border-white/15 px-5 py-4 shrink-0 min-w-[230px]">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300 block">
            Current Partner Rate
          </span>
          <div className="text-2xl sm:text-3xl font-bold text-white tabular-nums mt-1">
            {commissionPercentage}%
          </div>
          <p className="text-xs text-[#9EC0FF] mt-0.5 font-medium tabular-nums">
            ₦{Math.round((monthlyPriceNgn * commissionPercentage) / 100).toLocaleString()} per Monthly (₦{monthlyPriceNgn.toLocaleString()}) · ₦{Math.round((annualPriceNgn * commissionPercentage) / 100).toLocaleString()} per Annual (₦{annualPriceNgn.toLocaleString()})
          </p>
          <p className="text-[11px] text-slate-300 mt-2 leading-snug">
            Rates are not permanently guaranteed and may change.
          </p>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2.5">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="bg-white rounded-3xl border border-[#DCE6FA] p-10 text-center text-xs text-slate-500">
          Loading referral partner profile...
        </div>
      ) : !referrer || referrer.status === 'rejected' ? (
        /* Referrer Application Form */
        <div className="bg-white rounded-3xl border border-[#DCE6FA] p-6 sm:p-8 space-y-6 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#DCE6FA]">
            <div>
              <h2 className="text-base sm:text-lg font-bold text-[#101C36]">
                Apply to Become a STOQWISE Referrer
              </h2>
              <p className="text-xs text-slate-600 mt-1">
                Choose a unique STOQWISE username and enter your bank payout details. Applications remain pending until approved by STOQWISE administration.
              </p>
            </div>
            <div className="text-xs font-semibold text-[#2457D6] bg-[#EEF4FF] border border-[#C5D6F5] px-3 py-1.5 rounded-xl shrink-0">
              Account: {user?.email}
            </div>
          </div>

          {referrer?.status === 'rejected' && (
            <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs space-y-1">
              <p className="font-bold">Previous Application Declined</p>
              <p>{referrer.rejectionReason || 'Please verify your legal and payout details and reapply.'}</p>
            </div>
          )}

          {applyError && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{applyError}</span>
            </div>
          )}

          <form onSubmit={handleApplyReferrer} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="ref-username" className="block text-xs font-semibold text-[#101C36] mb-1.5">
                  STOQWISE Username * (Unique across all referrers)
                </label>
                <input
                  id="ref-username"
                  type="text"
                  required
                  minLength={3}
                  maxLength={30}
                  value={stoqwiseUsername}
                  onChange={(e) => setStoqwiseUsername(e.target.value.toLowerCase())}
                  placeholder="e.g. prince_logistics"
                  className={`${INPUT_CLASS} font-mono`}
                />
                {usernameAvailability.status === 'checking' && (
                  <p className="text-[11px] text-[#2457D6] mt-1 font-medium">
                    Checking username availability...
                  </p>
                )}
                {usernameAvailability.status === 'available' && (
                  <p className="text-[11px] text-emerald-700 mt-1 font-semibold flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{usernameAvailability.message}</span>
                  </p>
                )}
                {usernameAvailability.status === 'taken' && (
                  <p className="text-[11px] text-rose-700 mt-1 font-semibold flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>{usernameAvailability.message}</span>
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="ref-legal-name" className="block text-xs font-semibold text-[#101C36] mb-1.5">
                  Full Legal Name *
                </label>
                <input
                  id="ref-legal-name"
                  type="text"
                  required
                  value={fullLegalName}
                  onChange={(e) => setFullLegalName(e.target.value)}
                  placeholder="Matches your bank account name"
                  className={INPUT_CLASS}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                  Phone Number *
                </label>
                <input
                  type="tel"
                  required
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  placeholder="+234 800 000 0000"
                  className={INPUT_CLASS}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                  Bank Name *
                </label>
                <input
                  type="text"
                  required
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  placeholder="e.g. PalmPay, GTBank, Access Bank"
                  className={INPUT_CLASS}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                  Bank Account Name *
                </label>
                <input
                  type="text"
                  required
                  value={bankAccountName}
                  onChange={(e) => setBankAccountName(e.target.value)}
                  placeholder="Exact name on bank account"
                  className={INPUT_CLASS}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                  Bank Account Number *
                </label>
                <input
                  type="text"
                  required
                  value={bankAccountNumber}
                  onChange={(e) => setBankAccountNumber(e.target.value)}
                  placeholder="e.g. 09126254032"
                  className={`${INPUT_CLASS} font-mono tabular-nums`}
                />
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-[#EEF4FF] border border-[#C5D6F5] flex items-start gap-2.5 text-xs text-slate-700">
              <Lock className="w-4 h-4 text-[#2457D6] shrink-0 mt-0.5" />
              <span>
                Your bank payout details are strictly private and visible only to your account and the STOQWISE platform owner for manual commission settlement.
              </span>
            </div>

            <label className="flex items-start gap-2.5 cursor-pointer select-none pt-1">
              <input
                type="checkbox"
                checked={acceptedTerms}
                onChange={(e) => setAcceptedTerms(e.target.checked)}
                className="w-4 h-4 mt-0.5 rounded text-[#2457D6] border-slate-400 cursor-pointer shrink-0"
              />
              <span className="text-xs text-slate-700 leading-relaxed">
                I confirm my details are accurate and accept the STOQWISE Referral Partner Terms, including manual commission verification and payout tracking. I understand that referral commission percentages are not permanently guaranteed and that STOQWISE reserves the right to modify, adjust, suspend or discontinue its referral programme at any time, including changing referral commission percentages, eligibility requirements, reward structures and other programme conditions, subject to applicable law. Any changes will be communicated through appropriate official channels.
              </span>
            </label>

            <button
              type="submit"
              disabled={applying || !acceptedTerms}
              className="px-6 py-3 min-h-[44px] bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#1D46B8] hover:to-[#16389A] disabled:from-slate-200 disabled:to-slate-200 disabled:text-slate-500 text-white font-bold text-xs sm:text-sm rounded-xl transition-all cursor-pointer disabled:cursor-not-allowed shadow-sm"
            >
              {applying ? 'Submitting Application...' : 'Submit Referee Application'}
            </button>
          </form>
        </div>
      ) : referrer.status === 'pending' ? (
        /* Pending Admin Review */
        <div className="bg-white rounded-3xl border border-[#DCE6FA] p-6 sm:p-8 space-y-5 shadow-xs">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#FFF7ED] border border-[#FDBA74] text-[#FF922E] flex items-center justify-center shrink-0">
              <Clock className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#101C36]">
                Referee Application Pending Approval
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 mt-1">
                Your application under STOQWISE username <strong className="font-mono text-[#101C36]">@{referrer.stoqwiseUsername}</strong> has been received and is awaiting STOQWISE owner approval. Your referral code and shareable link will appear here once approved.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 p-4 rounded-2xl bg-[#EEF4FF] border border-[#C5D6F5] text-xs">
            <div>
              <span className="text-slate-500 block">Legal Name</span>
              <span className="font-bold text-[#101C36]">{referrer.fullLegalName}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Phone Number</span>
              <span className="font-bold text-[#101C36] tabular-nums">{referrer.phoneNumber}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Payout Account</span>
              <span className="font-bold text-[#101C36]">
                {referrer.bankName} · {referrer.bankAccountNumber}
              </span>
            </div>
          </div>
        </div>
      ) : (
        /* Approved Partner Dashboard */
        <div className="space-y-6">
          {/* Code & Shareable Link + Summary Figures */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            <div className="lg:col-span-6 bg-white rounded-3xl border border-[#DCE6FA] p-6 space-y-4 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-bold text-[#101C36] flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-600" />
                  <span>Approved Partner Credentials</span>
                </h2>
                <span className="font-mono text-xs font-bold text-[#2457D6]">
                  @{referrer.stoqwiseUsername}
                </span>
              </div>

              <div className="p-4 rounded-2xl bg-[#EEF4FF] border border-[#C5D6F5] flex items-center justify-between gap-3">
                <div>
                  <span className="text-[11px] font-semibold text-slate-500 block">
                    Your Referral Code
                  </span>
                  <span className="text-xl font-mono font-bold text-[#101C36] tracking-wider">
                    {referrer.referralCode}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => copyValue('code', referrer.referralCode || '')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-[#C5D6F5] text-xs font-bold text-[#2457D6] hover:bg-[#DCE6FA] cursor-pointer shrink-0"
                >
                  {copiedKey === 'code' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedKey === 'code' ? 'Copied' : 'Copy Code'}</span>
                </button>
              </div>

              <div className="space-y-1.5">
                <span className="text-xs font-semibold text-slate-600 block">
                  Shareable Registration Link
                </span>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={shareLink}
                    className="flex-1 px-3 py-2 bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs font-mono text-[#101C36]"
                  />
                  <button
                    type="button"
                    onClick={() => copyValue('link', shareLink)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#101C36] hover:bg-[#1B2F5A] text-white text-xs font-bold rounded-xl cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {copiedKey === 'link' ? <Check className="w-3.5 h-3.5 text-[#FF922E]" /> : <Copy className="w-3.5 h-3.5 text-[#FF922E]" />}
                    <span>{copiedKey === 'link' ? 'Copied' : 'Copy Link'}</span>
                  </button>
                </div>
              </div>

              <div className="pt-2 border-t border-[#DCE6FA] text-xs text-slate-600 flex flex-wrap gap-x-4 gap-y-1">
                <span>
                  Payout Bank: <strong className="text-[#101C36]">{referrer.bankName}</strong>
                </span>
                <span>
                  Account: <strong className="font-mono text-[#101C36]">{referrer.bankAccountNumber}</strong> ({referrer.bankAccountName})
                </span>
              </div>
            </div>

            <div className="lg:col-span-6 bg-[#EEF4FF] rounded-3xl border border-[#DCE6FA] overflow-hidden grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#C5D6F5]">
              <div className="p-6 flex flex-col justify-center">
                <span className="text-xs font-semibold text-slate-600">Total Earned</span>
                <p className="text-2xl sm:text-3xl font-bold text-[#101C36] tabular-nums mt-2">
                  ₦{totalEarned.toLocaleString()}
                </p>
                <span className="text-xs text-slate-500 mt-1 tabular-nums">
                  {referredCompanies.length} referred company(ies)
                </span>
              </div>

              <div className="p-6 flex flex-col justify-center">
                <span className="text-xs font-semibold text-slate-600">Total Paid</span>
                <p className="text-2xl sm:text-3xl font-bold text-emerald-700 tabular-nums mt-2">
                  ₦{totalPaid.toLocaleString()}
                </p>
                <span className="text-xs text-slate-500 mt-1">Settled payouts</span>
              </div>

              <div className="p-6 flex flex-col justify-center">
                <span className="text-xs font-semibold text-slate-600">Pending Payout</span>
                <p className="text-2xl sm:text-3xl font-bold text-[#B85908] tabular-nums mt-2">
                  ₦{totalUnpaid.toLocaleString()}
                </p>
                <span className="text-xs text-slate-500 mt-1">Awaiting payout</span>
              </div>
            </div>
          </div>

          {/* Referred Companies Table */}
          <div className="bg-white rounded-3xl border border-[#DCE6FA] overflow-hidden shadow-xs">
            <div className="px-6 py-4 bg-[#EEF4FF] border-b border-[#DCE6FA] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users2 className="w-4 h-4 text-[#2457D6]" />
                <h3 className="text-sm sm:text-base font-bold text-[#101C36]">
                  Referred Transport Companies
                </h3>
              </div>
              <span className="text-xs font-bold text-[#2457D6] tabular-nums">
                {referredCompanies.length} total
              </span>
            </div>

            {referredCompanies.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No companies have registered with your referral code yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs sm:text-sm">
                  <thead className="bg-white text-slate-500 text-[11px] uppercase font-bold tracking-wider border-b border-[#DCE6FA]">
                    <tr>
                      <th className="py-3 px-6">Company Name</th>
                      <th className="py-3 px-4">Company Code</th>
                      <th className="py-3 px-4">Subscription Status</th>
                      <th className="py-3 px-6 text-right">Registered</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF4FF]">
                    {referredCompanies.map((c) => (
                      <tr key={c.id} className="hover:bg-[#EEF4FF]/50">
                        <td className="py-3 px-6 font-bold text-[#101C36]">{c.name}</td>
                        <td className="py-3 px-4 font-mono text-xs text-[#2457D6] font-semibold">
                          {c.code}
                        </td>
                        <td className="py-3 px-4 capitalize font-semibold text-slate-700">
                          {c.subscriptionStatus}
                        </td>
                        <td className="py-3 px-6 text-right text-slate-500 tabular-nums">
                          {new Date(c.createdAt).toLocaleDateString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Commission Earnings Ledger */}
          <div className="bg-white rounded-3xl border border-[#DCE6FA] overflow-hidden shadow-xs">
            <div className="px-6 py-4 bg-[#EEF4FF] border-b border-[#DCE6FA] flex items-center justify-between">
              <h3 className="text-sm sm:text-base font-bold text-[#101C36]">
                Commission Earnings &amp; Payout History
              </h3>
              <span className="text-xs font-bold text-[#2457D6] tabular-nums">
                {commissions.length} record(s)
              </span>
            </div>

            {commissions.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Commissions appear here automatically whenever a referred company&apos;s STOQWISE Pro payment is approved.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs sm:text-sm">
                  <thead className="bg-white text-slate-500 text-[11px] uppercase font-bold tracking-wider border-b border-[#DCE6FA]">
                    <tr>
                      <th className="py-3 px-6">Earned Date</th>
                      <th className="py-3 px-4">Referred Company</th>
                      <th className="py-3 px-4">Payment</th>
                      <th className="py-3 px-4">Rate</th>
                      <th className="py-3 px-4">Commission</th>
                      <th className="py-3 px-6 text-right">Payout Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEF4FF]">
                    {commissions.map((comm) => (
                      <tr key={comm.id} className="hover:bg-[#EEF4FF]/50">
                        <td className="py-3 px-6 whitespace-nowrap tabular-nums text-slate-600">
                          {new Date(comm.earnedAt).toLocaleDateString()}
                        </td>
                        <td className="py-3 px-4 font-bold text-[#101C36]">
                          {comm.referredCompanyName}{' '}
                          <span className="font-mono text-xs text-[#2457D6] font-semibold">
                            ({comm.referredCompanyCode})
                          </span>
                        </td>
                        <td className="py-3 px-4 tabular-nums text-slate-700">
                          ₦{Number(comm.paymentAmountNgn).toLocaleString()}
                        </td>
                        <td className="py-3 px-4 tabular-nums font-semibold text-slate-700">
                          {comm.commissionPercentage}%
                        </td>
                        <td className="py-3 px-4 tabular-nums font-bold text-[#101C36]">
                          ₦{Number(comm.commissionAmountNgn).toLocaleString()}
                        </td>
                        <td className="py-3 px-6 text-right whitespace-nowrap">
                          {comm.status === 'paid' ? (
                            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>
                                Paid{comm.payoutDate ? ` · ${new Date(comm.payoutDate).toLocaleDateString()}` : ''}
                              </span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#B85908]">
                              <Clock className="w-3.5 h-3.5 text-[#FF922E]" />
                              <span>Not Paid</span>
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
