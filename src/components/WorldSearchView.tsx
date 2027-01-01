import React, { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import {
  Globe,
  Search,
  Package,
  Building2,
  MapPin,
  Clock,
  AlertTriangle,
  ShieldCheck,
  RefreshCw,
  Info,
  Phone,
  X,
  Lock,
  ArrowRight,
} from 'lucide-react';
import { ModalPortal } from './ModalPortal';

interface WorldSearchResult {
  found: boolean;
  message?: string;
  waybillCode?: string;
  companyName?: string;
  companyCode?: string;
  senderName?: string;
  senderPhone?: string;
  receiverName?: string;
  receiverPhone?: string;
  description?: string;
  quantity?: number | string;
  parcelCount?: number | string;
  remainingCount?: number | string;
  collectedCount?: number;
  origin?: string;
  destination?: string;
  fromCity?: string;
  toCity?: string;
  photos?: string[];
  status?: string;
  storageLocation?: string;
  driverName?: string;
  driverPhone?: string;
  vehicleNumber?: string;
  isDamaged?: boolean;
  damageNotes?: string;
  createdAt?: string;
  receivedAt?: string;
  dispatchedAt?: string;
  arrivalConfirmedAt?: string;
}

interface WorldSearchViewProps {
  onNavigateToBilling?: () => void;
}

export const WorldSearchView: React.FC<WorldSearchViewProps> = ({ onNavigateToBilling }) => {
  const { user, subscription } = useAuth();
  const [searchCode, setSearchCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<WorldSearchResult | null>(null);
  const [searchedCode, setSearchedCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [selectedPhoto, setSelectedPhoto] = useState<string | null>(null);

  const hasFullAccess = subscription ? subscription.hasFullAccess : true;

  if (!hasFullAccess) {
    return (
      <div className="space-y-6 w-full pb-6">
        <div className="rounded-3xl bg-stoq-navy-mesh text-white p-6 sm:p-7 shadow-lg shadow-[#101C36]/15">
          <p className="text-xs font-bold uppercase tracking-wider text-[#FF922E] flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-[#FF922E]" />
            <span>STOQWISE Pro Feature</span>
          </p>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white mt-1">
            Network World Search
          </h1>
        </div>

        <div className="bg-white rounded-3xl border border-[#DCE6FA] p-8 max-w-2xl space-y-4 shadow-xs">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#EEF4FF] border border-[#C5D6F5] text-[#2457D6] flex items-center justify-center shrink-0">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#101C36]">
                Active STOQWISE Pro Subscription Required
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 mt-1 leading-relaxed">
                {subscription?.isSuspended
                  ? 'Your company account is currently suspended. Review your Subscription & Billing status for details.'
                  : `Your ${subscription?.trialDays ?? 14}-day free trial or STOQWISE subscription has ended. World Search across the carrier network resumes once STOQWISE PRO (₦${(subscription?.proPriceNgn ?? 10000).toLocaleString()}/month) or STOQWISE BUSINESS (₦${(subscription?.businessPriceNgn ?? 15000).toLocaleString()}/month) is active.`}
              </p>
            </div>
          </div>

          {onNavigateToBilling && (
            <button
              type="button"
              onClick={onNavigateToBilling}
              className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[42px] bg-gradient-to-r from-[#2457D6] to-[#1D46B8] text-white font-bold text-xs rounded-xl cursor-pointer shadow-sm"
            >
              <span>Go to Subscription &amp; Billing</span>
              <ArrowRight className="w-4 h-4 text-[#FF922E]" />
            </button>
          )}
        </div>
      </div>
    );
  }

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = searchCode.trim().toUpperCase();
    if (!clean) {
      setError('Please enter a complete Waybill Code.');
      return;
    }

    setLoading(true);
    setError(null);
    setSearchedCode(clean);

    try {
      const res = await fetch(`/api/network/world-search?code=${encodeURIComponent(clean)}`, {
        headers: {
          'x-user-id': user?.id || '',
          'x-company-id': user?.companyId || '',
        },
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to complete World Search.');
      }

      const data: WorldSearchResult = await res.json();
      setResult(data);
    } catch (err: any) {
      setError(err.message || 'Network error performing World Search.');
      setResult(null);
    } finally {
      setLoading(false);
    }
  };

  const handleReset = () => {
    setSearchCode('');
    setResult(null);
    setSearchedCode('');
    setError(null);
    setSelectedPhoto(null);
  };

  return (
    <div className="space-y-6 w-full pb-6">
      {/* Deep Navy Architectural Header */}
      <div className="rounded-3xl bg-stoq-navy-mesh text-white p-6 sm:p-7 shadow-lg shadow-[#101C36]/15 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-[#FF922E] flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-[#FF922E]" />
            <span>Cross-Carrier Lookup</span>
          </p>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white mt-1">
            Network World Search
          </h1>
          <p className="text-xs sm:text-sm text-slate-300 mt-1 max-w-2xl">
            Search for parcels using their complete waybill code across STOQWISE&apos;s participating network rather than being restricted to a single branch.
          </p>
        </div>
        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300 shrink-0">
          <ShieldCheck className="w-4 h-4" />
          <span>Audit-Logged Verification</span>
        </div>
      </div>

      {/* Unified Search Surface */}
      <div className="bg-white rounded-3xl p-5 sm:p-6 border border-[#DCE6FA] shadow-xs">
        <form onSubmit={handleSearch} className="space-y-4">
          <div>
            <label htmlFor="worldSearchInput" className="block text-sm font-bold text-[#101C36] mb-1">
              Complete Waybill Code
            </label>
            <p className="text-xs text-slate-500 mb-3">
              Always enter the complete waybill code (full 5-digit, 6-digit, or tiered code) for accurate results across participating branches and carriers. Partial codes, names, and phone numbers are excluded for cross-carrier privacy.
            </p>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#2457D6]" />
                <input
                  id="worldSearchInput"
                  type="text"
                  value={searchCode}
                  onChange={(e) => setSearchCode(e.target.value)}
                  placeholder="e.g. 58321, 672941, or 5832A1"
                  className="w-full pl-10 pr-4 py-2.5 min-h-[46px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm font-mono font-bold text-[#101C36] uppercase tracking-wider placeholder:normal-case placeholder:font-sans placeholder:tracking-normal placeholder:text-slate-500 focus:bg-white focus:outline-none focus:ring-3 focus:ring-[#2457D6]/15 focus:border-[#2457D6] transition-all"
                  autoComplete="off"
                  spellCheck="false"
                  disabled={loading}
                />
              </div>
              <button
                type="submit"
                disabled={loading || !searchCode.trim()}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[46px] bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#1D46B8] hover:to-[#16389A] disabled:from-slate-200 disabled:to-slate-200 disabled:text-slate-500 text-white font-semibold rounded-xl transition-all cursor-pointer disabled:cursor-not-allowed whitespace-nowrap shrink-0 text-sm shadow-sm"
              >
                {loading ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Searching...</span>
                  </>
                ) : (
                  <>
                    <Globe className="w-4 h-4 text-[#FF922E]" />
                    <span>Execute World Search</span>
                  </>
                )}
              </button>
              {(result || error) && (
                <button
                  type="button"
                  onClick={handleReset}
                  className="px-4 py-2.5 min-h-[46px] bg-[#EEF4FF] hover:bg-[#DCE6FA] border border-[#C5D6F5] text-[#101C36] font-semibold rounded-xl transition-colors cursor-pointer text-sm whitespace-nowrap shrink-0"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {error && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs sm:text-sm flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
              <span>{error}</span>
            </div>
          )}
        </form>
      </div>

      {/* Results Sheet */}
      {result && (
        <div>
          {!result.found ? (
            <div className="bg-white rounded-3xl p-10 text-center border border-[#DCE6FA] space-y-3 shadow-xs">
              <div className="w-12 h-12 rounded-2xl bg-[#FFF7ED] text-[#FF922E] mx-auto flex items-center justify-center">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <h2 className="text-lg font-bold text-[#101C36] tracking-tight">
                NO MATCHING WAYBILL FOUND
              </h2>
              <p className="text-sm text-slate-600 max-w-md mx-auto">
                Waybill Code <span className="font-mono font-bold text-[#101C36] bg-[#EEF4FF] px-2 py-0.5 rounded">{searchedCode}</span> does
                not match any active consignment across the STOQWISE network.
              </p>
              <div className="text-xs text-slate-400 pt-1 flex items-center justify-center gap-1.5">
                <Info className="w-3.5 h-3.5" />
                <span>Deleted waybills, partial codes, and unregistered numbers are excluded.</span>
              </div>
            </div>
          ) : (
            <div className="bg-white rounded-3xl border border-[#DCE6FA] overflow-hidden divide-y divide-[#DCE6FA] shadow-xs">
              {/* Header Strip */}
              <div className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3.5">
                  <div className="w-11 h-11 rounded-xl bg-[#EEF4FF] border border-[#C5D6F5] text-[#2457D6] flex items-center justify-center shrink-0">
                    <Package className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-medium text-slate-500">Original Waybill</span>
                      <span aria-hidden="true" className="text-slate-300">/</span>
                      <span className="inline-flex items-center gap-1.5 font-bold text-emerald-700">
                        <span className="w-2 h-2 rounded-full bg-emerald-600" />
                        <span>Active Network Record</span>
                      </span>
                    </div>
                    <div className="text-2xl font-bold font-mono tracking-wider text-[#101C36] mt-0.5">
                      {result.waybillCode}
                    </div>
                  </div>
                </div>

                <div className="sm:text-right">
                  <span className="text-xs font-medium text-slate-500 block">Originating Company</span>
                  <div className="flex items-center sm:justify-end gap-2 mt-0.5">
                    <Building2 className="w-4 h-4 text-[#2457D6] shrink-0" />
                    <span className="text-base font-bold text-[#101C36]">
                      {result.companyName || 'Not provided'}
                    </span>
                    {result.companyCode && result.companyCode !== 'Not provided' && (
                      <span className="text-xs font-mono text-[#2457D6] bg-[#EEF4FF] border border-[#C5D6F5] px-2 py-0.5 rounded font-bold">
                        {result.companyCode}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Sender & Receiver Split */}
              <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[#DCE6FA]">
                <div className="p-5 sm:p-6 space-y-1.5">
                  <span className="text-xs font-semibold text-slate-500 block">Sender Details</span>
                  <div className="text-sm font-bold text-[#101C36]">
                    {result.senderName || 'Not provided'}
                  </div>
                  <div className="text-xs text-slate-600 flex items-center gap-1.5 font-mono tabular-nums">
                    <Phone className="w-3.5 h-3.5 text-[#2457D6]" />
                    <span>{result.senderPhone || 'Not provided'}</span>
                  </div>
                </div>

                <div className="p-5 sm:p-6 space-y-1.5">
                  <span className="text-xs font-semibold text-slate-500 block">Receiver Details</span>
                  <div className="text-sm font-bold text-[#101C36]">
                    {result.receiverName || 'Not provided'}
                  </div>
                  <div className="text-xs text-slate-600 flex items-center gap-1.5 font-mono tabular-nums">
                    <Phone className="w-3.5 h-3.5 text-[#2457D6]" />
                    <span>{result.receiverPhone || 'Not provided'}</span>
                  </div>
                </div>
              </div>

              {/* Quantity, Origin & Destination Hairline KPI Row */}
              <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#C5D6F5] bg-[#EEF4FF]">
                <div className="p-5">
                  <span className="text-xs font-bold text-[#2457D6] block">Registered Quantity</span>
                  <div className="text-xl font-bold text-[#101C36] tabular-nums mt-1">
                    {result.quantity ?? result.parcelCount ?? 'Not provided'}
                    {typeof (result.quantity ?? result.parcelCount) === 'number' && (
                      <span className="text-xs font-normal text-slate-500 ml-1.5">parcels</span>
                    )}
                  </div>
                </div>

                <div className="p-5">
                  <span className="text-xs font-semibold text-slate-600 block">Origin (FROM)</span>
                  <div className="text-base font-bold text-[#101C36] mt-1 flex items-center gap-1.5">
                    <MapPin className="w-4 h-4 text-[#2457D6] shrink-0" />
                    <span>{result.origin || result.fromCity || 'Not provided'}</span>
                  </div>
                </div>

                <div className="p-5">
                  <span className="text-xs font-semibold text-slate-600 block">Destination (TO)</span>
                  <div className="text-base font-bold text-[#101C36] mt-1 flex items-center gap-1.5">
                    <MapPin className="w-4 h-4 text-[#FF922E] shrink-0" />
                    <span>{result.destination || result.toCity || 'Not provided'}</span>
                  </div>
                </div>
              </div>

              {/* Parcel Description & Handling Details */}
              <div className="p-6 space-y-5">
                <div>
                  <span className="text-xs font-semibold text-slate-500 block mb-1">Parcel Description</span>
                  <p className="text-sm text-[#101C36] font-medium whitespace-pre-wrap leading-relaxed">
                    {result.description || 'Not provided'}
                  </p>
                </div>

                <div className="pt-4 border-t border-[#EEF4FF] grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                  <div>
                    <span className="text-slate-500 block">Current Status</span>
                    <span className="font-bold text-[#101C36] capitalize mt-0.5 block">
                      {result.status ? (result.status === 'dispatched' ? 'in storage' : result.status.replace(/_/g, ' ')) : 'Not provided'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Registration Timestamp</span>
                    <span className="font-medium text-[#101C36] flex items-center gap-1 mt-0.5 tabular-nums">
                      <Clock className="w-3.5 h-3.5 text-[#2457D6]" />
                      {result.createdAt && result.createdAt !== 'Not provided'
                        ? new Date(result.createdAt).toLocaleString()
                        : 'Not provided'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Depot Storage Location</span>
                    <span className="font-semibold text-[#101C36] mt-0.5 block">
                      {result.storageLocation || 'Not provided'}
                    </span>
                  </div>
                </div>

                {/* Parcel Photos */}
                <div className="pt-4 border-t border-[#EEF4FF]">
                  <span className="text-xs font-semibold text-slate-500 block mb-2.5">
                    Available Parcel Photos
                  </span>

                  {Array.isArray(result.photos) && result.photos.length > 0 ? (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      {result.photos.map((photo, idx) => (
                        <div
                          key={idx}
                          onClick={() => setSelectedPhoto(photo)}
                          className="group relative aspect-square rounded-xl overflow-hidden border border-[#DCE6FA] bg-[#EEF4FF] cursor-pointer hover:ring-2 hover:ring-[#2457D6]"
                        >
                          <img
                            src={photo}
                            alt={`Parcel photo ${idx + 1}`}
                            className="w-full h-full object-cover"
                          />
                          <div className="absolute inset-0 bg-[#101C36]/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white text-xs font-semibold">
                            View
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400">No parcel photos attached</p>
                  )}
                </div>

                {/* Damage Warning */}
                {result.isDamaged && (
                  <div className="p-4 rounded-xl border border-rose-200 bg-rose-50 text-rose-800 space-y-1">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-rose-700">
                      <AlertTriangle className="w-4 h-4 text-rose-600" />
                      <span>Transit Damage Flagged</span>
                    </div>
                    <p className="text-sm">{result.damageNotes || 'Inspected with transit damage.'}</p>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Photo Modal */}
      {selectedPhoto && (
        <ModalPortal onClose={() => setSelectedPhoto(null)}>
          <div
            className="fixed inset-0 z-[100] bg-[#101C36]/85 flex items-center justify-center p-4 backdrop-blur-xs overflow-hidden"
            onClick={() => setSelectedPhoto(null)}
          >
            <div className="relative max-w-3xl max-h-[90vh] animate-stoq-modal" onClick={(e) => e.stopPropagation()}>
              <img
                src={selectedPhoto}
                alt="Parcel Full View"
                className="max-h-[85vh] w-auto mx-auto rounded-2xl object-contain"
              />
              <button
                type="button"
                onClick={() => setSelectedPhoto(null)}
                className="absolute top-2 right-2 p-2 bg-black/70 text-white rounded-full hover:bg-black cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
        </ModalPortal>
      )}
    </div>
  );
};
