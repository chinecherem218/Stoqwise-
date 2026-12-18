import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { Consignment, Company, Branch } from '../types';
import {
  ArrowRight,
  CheckCircle2,
  Copy,
  Printer,
  QrCode,
  Share2,
  Building2,
  Camera,
  Image as ImageIcon,
  AlertCircle,
  X,
  Loader2,
} from 'lucide-react';
import { Footer } from './Footer';
import { compressImageFile } from '../utils/imageUtils';
import {
  PORTAL_DRAFT_FIELDS_KEY,
  PORTAL_DRAFT_MEDIA_KEY,
  PORTAL_MODAL_OPEN_KEY,
  clearDraftMedia,
  loadDraftMedia,
  readSessionJson,
  removeSessionKey,
  saveDraftMedia,
  setNativeSwipeRefreshLocked,
  writeSessionJson,
} from '../utils/formDraftStorage';

interface CustomerWaybillPortalProps {
  initialCompanyCode?: string;
  onClose?: () => void;
  onRegisterCompany?: () => void;
  isStandalone?: boolean;
}

interface PortalDraftFields {
  companyCode: string;
  fromCity: string;
  toCity: string;
  parcelCount: string;
  description: string;
  senderName: string;
  senderPhone: string;
  receiverName: string;
  receiverPhone: string;
  scrollTop: number;
}

interface PortalDraftMedia {
  photoBase64: string | null;
}

const COMMON_HUBS = [
  'Aba',
  'Onitsha',
  'Lagos',
  'Abuja',
  'Kano',
  'Port Harcourt',
  'Enugu',
  'Benin City',
  'Kaduna',
  'Ibadan',
  'Owerri',
  'Asaba',
];

const FIELD_CLASS =
  'w-full px-3.5 py-2.5 min-h-[44px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm font-medium text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-3 focus:ring-[#2457D6]/15 transition-all';

export const CustomerWaybillPortal: React.FC<CustomerWaybillPortalProps> = ({
  initialCompanyCode = '',
  onClose,
  onRegisterCompany,
  isStandalone = false,
}) => {
  const initialDraft = readSessionJson<Partial<PortalDraftFields>>(PORTAL_DRAFT_FIELDS_KEY);
  const hadDraftCompanyCodeRef = useRef<boolean>(Boolean(initialDraft?.companyCode?.trim()));

  useEffect(() => {
    if (isStandalone) {
      const prevTitle = document.title;
      document.title = 'Customer Waybill Portal – STOQWISE Transport Network';

      const origin = typeof window !== 'undefined' ? window.location.origin : 'https://stoqwise.com.ng';
      const canonicalEl = document.querySelector('link[rel="canonical"]');
      const prevCanonical = canonicalEl?.getAttribute('href') || `${origin}/`;
      if (canonicalEl) {
        canonicalEl.setAttribute('href', `${origin}/portal`);
      }

      const descEl = document.querySelector('meta[name="description"]');
      const prevDesc = descEl?.getAttribute('content') || '';
      if (descEl) {
        descEl.setAttribute(
          'content',
          'Pre-register your parcel waybill online with your registered Nigerian transport company using STOQWISE.'
        );
      }

      return () => {
        document.title = prevTitle;
        if (canonicalEl) {
          canonicalEl.setAttribute('href', prevCanonical);
        }
        if (descEl && prevDesc) {
          descEl.setAttribute('content', prevDesc);
        }
      };
    }
  }, [isStandalone]);

  const [companyCode, setCompanyCode] = useState(
    () => initialDraft?.companyCode ?? (initialCompanyCode || '')
  );
  const [company, setCompany] = useState<Company | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [loadingCompany, setLoadingCompany] = useState(false);
  const [companyVerified, setCompanyVerified] = useState(false);
  const [companyLookupError, setCompanyLookupError] = useState<string | null>(null);

  const [fromCity, setFromCity] = useState(() => initialDraft?.fromCity ?? 'Aba');
  const [toCity, setToCity] = useState(() => initialDraft?.toCity ?? 'Lagos');
  const [parcelCount, setParcelCount] = useState<string>(() => initialDraft?.parcelCount ?? '');
  const [description, setDescription] = useState(() => initialDraft?.description ?? '');
  const [senderName, setSenderName] = useState(() => initialDraft?.senderName ?? '');
  const [senderPhone, setSenderPhone] = useState(() => initialDraft?.senderPhone ?? '');
  const [receiverName, setReceiverName] = useState(() => initialDraft?.receiverName ?? '');
  const [receiverPhone, setReceiverPhone] = useState(() => initialDraft?.receiverPhone ?? '');
  const [photoBase64, setPhotoBase64] = useState<string | null>(null);
  const [photoProcessing, setPhotoProcessing] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedWaybill, setSubmittedWaybill] = useState<Consignment | null>(null);
  const [copied, setCopied] = useState(false);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const savedScrollTopRef = useRef<number>(
    typeof initialDraft?.scrollTop === 'number' ? initialDraft.scrollTop : 0
  );
  const pendingScrollRestoreRef = useRef<boolean>(false);
  const mediaHydratedRef = useRef<boolean>(false);
  const submittingRef = useRef<boolean>(false);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  const readCurrentScrollTop = useCallback((): number => {
    if (isStandalone) {
      return typeof window !== 'undefined' ? window.scrollY || document.documentElement.scrollTop || 0 : 0;
    }
    return rootRef.current?.parentElement?.scrollTop ?? savedScrollTopRef.current;
  }, [isStandalone]);

  const applyScrollTop = useCallback(
    (top: number) => {
      if (typeof window === 'undefined') return;
      if (isStandalone) {
        window.scrollTo(0, top);
      } else if (rootRef.current?.parentElement) {
        rootRef.current.parentElement.scrollTop = top;
      }
    },
    [isStandalone]
  );

  const persistFieldsNow = useCallback(
    (scrollOverride?: number) => {
      if (submittedWaybill) return;
      const scrollTop =
        typeof scrollOverride === 'number' ? scrollOverride : readCurrentScrollTop();
      savedScrollTopRef.current = scrollTop;
      const snapshot: PortalDraftFields = {
        companyCode,
        fromCity,
        toCity,
        parcelCount,
        description,
        senderName,
        senderPhone,
        receiverName,
        receiverPhone,
        scrollTop,
      };
      writeSessionJson(PORTAL_DRAFT_FIELDS_KEY, snapshot);
    },
    [
      submittedWaybill,
      readCurrentScrollTop,
      companyCode,
      fromCity,
      toCity,
      parcelCount,
      description,
      senderName,
      senderPhone,
      receiverName,
      receiverPhone,
    ]
  );

  const clearPersistedDraft = useCallback(() => {
    removeSessionKey(PORTAL_DRAFT_FIELDS_KEY);
    void clearDraftMedia(PORTAL_DRAFT_MEDIA_KEY);
  }, []);

  const fetchCompanyDetails = async (code: string): Promise<Company | null> => {
    const clean = (code || '').trim().toUpperCase();
    if (!clean) {
      setCompany(null);
      setBranches([]);
      setCompanyVerified(false);
      setCompanyLookupError(null);
      return null;
    }
    setLoadingCompany(true);
    setCompanyLookupError(null);
    try {
      const res = await fetch(`/api/public/company/${encodeURIComponent(clean)}`);
      const contentType = res.headers.get('content-type') || '';
      const data = contentType.includes('application/json') ? await res.json().catch(() => null) : null;

      if (res.ok && data?.success && data?.company) {
        setCompany(data.company);
        setBranches(data.branches || []);
        setCompanyVerified(true);
        setCompanyCode(data.company.code || clean);
        return data.company;
      }

      setCompany(null);
      setBranches([]);
      setCompanyVerified(false);

      if (res.status >= 500 || !data) {
        setCompanyLookupError(
          data?.error || 'Unable to reach the company database right now. Please try again in a moment.'
        );
      } else {
        setCompanyLookupError(data?.error || `No registered transport company found with code '${clean}'.`);
      }
      return null;
    } catch {
      setCompany(null);
      setBranches([]);
      setCompanyVerified(false);
      setCompanyLookupError('Connection error while verifying company code. Please check your network and try again.');
      return null;
    } finally {
      setLoadingCompany(false);
    }
  };

  useEffect(() => {
    const cleanInitial = initialCompanyCode.trim().toUpperCase();
    if (cleanInitial && !hadDraftCompanyCodeRef.current) {
      setCompanyCode(cleanInitial);
      void fetchCompanyDetails(cleanInitial);
    } else if (companyCode.trim()) {
      void fetchCompanyDetails(companyCode);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialCompanyCode]);

  // Hydrate persisted photo from IndexedDB on mount
  useEffect(() => {
    let cancelled = false;
    loadDraftMedia<PortalDraftMedia>(PORTAL_DRAFT_MEDIA_KEY).then((media) => {
      if (cancelled) return;
      if (media?.photoBase64) {
        setPhotoBase64((prev) => prev ?? media.photoBase64);
      }
      mediaHydratedRef.current = true;
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Restore scroll position after interrupted mobile browser / camera return
  useEffect(() => {
    if (savedScrollTopRef.current > 0) {
      const targetTop = savedScrollTopRef.current;
      requestAnimationFrame(() => applyScrollTop(targetTop));
    }
  }, [applyScrollTop]);

  // Persist scalar fields continuously while form is active
  useEffect(() => {
    persistFieldsNow();
  }, [persistFieldsNow]);

  // Persist photo asynchronously in IndexedDB
  useEffect(() => {
    if (submittedWaybill || !mediaHydratedRef.current) return;
    void saveDraftMedia<PortalDraftMedia>(PORTAL_DRAFT_MEDIA_KEY, { photoBase64 });
  }, [submittedWaybill, photoBase64]);

  // Track scroll position so returning from camera/gallery never jumps
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (isStandalone) {
      const onScroll = () => {
        savedScrollTopRef.current = window.scrollY || 0;
      };
      window.addEventListener('scroll', onScroll, { passive: true });
      return () => window.removeEventListener('scroll', onScroll);
    }
    const parent = rootRef.current?.parentElement;
    if (!parent) return;
    const onScroll = () => {
      savedScrollTopRef.current = parent.scrollTop;
    };
    parent.addEventListener('scroll', onScroll, { passive: true });
    return () => parent.removeEventListener('scroll', onScroll);
  }, [isStandalone]);

  // Lock native Android SwipeRefreshLayout when standalone portal has unsaved input
  useEffect(() => {
    if (!isStandalone) return;
    const hasUnsavedInput =
      !submittedWaybill &&
      Boolean(
        description.trim() ||
          parcelCount.trim() ||
          senderName.trim() ||
          senderPhone.trim() ||
          receiverName.trim() ||
          receiverPhone.trim() ||
          photoBase64 ||
          (companyCode.trim() && companyCode.trim().toUpperCase() !== initialCompanyCode.trim().toUpperCase())
      );
    setNativeSwipeRefreshLocked(hasUnsavedInput);
    return () => {
      if (hasUnsavedInput) {
        setNativeSwipeRefreshLocked(false);
      }
    };
  }, [
    isStandalone,
    submittedWaybill,
    description,
    parcelCount,
    senderName,
    senderPhone,
    receiverName,
    receiverPhone,
    photoBase64,
    companyCode,
    initialCompanyCode,
  ]);

  useLayoutEffect(() => {
    if (pendingScrollRestoreRef.current) {
      applyScrollTop(savedScrollTopRef.current);
      pendingScrollRestoreRef.current = false;
    }
  }, [photoBase64, photoProcessing, applyScrollTop]);

  const triggerFilePicker = (inputRef: React.RefObject<HTMLInputElement | null>) => {
    const el = inputRef.current;
    if (!el) return;
    const top = readCurrentScrollTop();
    savedScrollTopRef.current = top;
    persistFieldsNow(top);
    el.value = '';
    el.click();
  };

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (file.size > 15 * 1024 * 1024) {
      setError('Photo must be smaller than 15MB.');
      return;
    }

    savedScrollTopRef.current = readCurrentScrollTop();
    setPhotoProcessing(true);
    try {
      const compressed = await compressImageFile(file, 1000, 0.72);
      if (compressed) {
        pendingScrollRestoreRef.current = true;
        setPhotoBase64(compressed);
        void saveDraftMedia<PortalDraftMedia>(PORTAL_DRAFT_MEDIA_KEY, { photoBase64: compressed });
      }
    } finally {
      pendingScrollRestoreRef.current = true;
      setPhotoProcessing(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || submittingRef.current) return;
    setError(null);

    const cleanCode = companyCode.trim().toUpperCase();
    if (!cleanCode) {
      setError('Please enter your transport company code so STOQWISE knows which carrier to send your information to.');
      return;
    }

    let activeCompany = companyVerified && company?.code?.toUpperCase() === cleanCode ? company : null;
    if (!activeCompany) {
      activeCompany = await fetchCompanyDetails(cleanCode);
    }
    if (!activeCompany) {
      setError(`Could not verify company code '${cleanCode}'. Please check the code or try again.`);
      return;
    }

    const parsedCount = parseInt(String(parcelCount), 10);
    if (!parcelCount || isNaN(parsedCount) || parsedCount < 1 || !Number.isInteger(parsedCount)) {
      setError('Please enter the number of parcels as a positive whole number (e.g. 1, 2, 5).');
      return;
    }

    if (!description.trim()) {
      setError('Please provide a description of the goods you are sending.');
      return;
    }

    if (!fromCity.trim() || !toCity.trim()) {
      setError('Please enter both origin (FROM) and destination (TO).');
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);

    try {
      const res = await fetch('/api/public/waybills', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyCode: cleanCode,
          fromCity: fromCity.trim(),
          toCity: toCity.trim(),
          parcelCount: parsedCount,
          description: description.trim(),
          senderName: senderName.trim(),
          senderPhone: senderPhone.trim(),
          receiverName: receiverName.trim(),
          receiverPhone: receiverPhone.trim(),
          photos: photoBase64 ? [photoBase64] : [],
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.error || 'Failed to generate waybill pre-registration.');
      } else {
        clearPersistedDraft();
        setSubmittedWaybill(data.consignment);
      }
    } catch (err: any) {
      setError(err.message || 'Network error while booking waybill.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleCopyCode = () => {
    if (submittedWaybill?.code) {
      navigator.clipboard.writeText(submittedWaybill.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  };

  const whatsappShareUrl = submittedWaybill
    ? `https://api.whatsapp.com/send?text=${encodeURIComponent(
        `STOQWISE Official Waybill Pre-Registration\nCompany: ${company?.name || 'Transport Carrier'}\nWaybill Code: *${submittedWaybill.code}*\nRoute: ${submittedWaybill.fromCity} ➔ ${submittedWaybill.toCity}\nParcels: ${submittedWaybill.parcelCount} units\nDescription: ${submittedWaybill.description}\nReceiver: ${submittedWaybill.receiverName || 'To be collected'}\n\nPresent this code at the station parcel office.`
      )}`
    : '#';

  const handleReset = () => {
    clearPersistedDraft();
    setSubmittedWaybill(null);
    setDescription('');
    setParcelCount('');
    setSenderName('');
    setSenderPhone('');
    setReceiverName('');
    setReceiverPhone('');
    setPhotoBase64(null);
    savedScrollTopRef.current = 0;
  };

  const handleIntentionalClose = () => {
    clearPersistedDraft();
    removeSessionKey(PORTAL_MODAL_OPEN_KEY);
    setNativeSwipeRefreshLocked(false);
    onClose?.();
  };

  const handleIntentionalRegisterCompany = () => {
    clearPersistedDraft();
    removeSessionKey(PORTAL_MODAL_OPEN_KEY);
    setNativeSwipeRefreshLocked(false);
    onRegisterCompany?.();
  };

  return (
    <div
      ref={rootRef}
      className={`w-full ${isStandalone ? 'min-h-screen bg-[#EEF4FF] bg-stoq-dots flex flex-col justify-between' : ''}`}
    >
      {isStandalone && (
        <header className="bg-white/95 backdrop-blur-md border-b border-[#DCE6FA] sticky top-0 z-30">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <img
                src="/assets/aistudio/1794745645915_b3e090ec.jpg"
                alt="STOQWISE Logo"
                className="w-9 h-9 rounded-xl object-cover bg-white border border-[#DCE6FA] shadow-sm shrink-0"
              />
              <div>
                <span className="font-bold text-lg tracking-tight text-[#101C36] block leading-none">
                  STOQWISE
                </span>
                <span className="text-[10px] font-semibold tracking-wider uppercase text-[#2457D6]">
                  Waybill Portal
                </span>
              </div>
            </div>
            {onClose && (
              <button
                type="button"
                onClick={handleIntentionalClose}
                className="text-xs font-semibold text-[#101C36] hover:bg-[#DCE6FA] px-3.5 py-2 border border-[#C5D6F5] rounded-xl bg-[#EEF4FF] transition-colors cursor-pointer"
              >
                Staff Sign In
              </button>
            )}
          </div>
        </header>
      )}

      <div className={`max-w-3xl mx-auto w-full ${isStandalone ? 'px-4 sm:px-6 py-8 sm:py-10 flex-1' : ''}`}>
        {/* Main Unified Container */}
        <div className="bg-white rounded-3xl shadow-xl shadow-[#101C36]/10 border border-[#DCE6FA] overflow-hidden">
          {/* Deep Navy Architectural Banner */}
          <div className="relative bg-stoq-navy-mesh px-6 sm:px-8 py-6 sm:py-7 text-white overflow-hidden">
            <svg
              aria-hidden="true"
              className="absolute right-0 top-0 h-full w-48 text-[#2457D6]/20 pointer-events-none"
              viewBox="0 0 200 120"
              fill="none"
            >
              <circle cx="170" cy="20" r="90" stroke="currentColor" strokeWidth="1.5" />
              <circle cx="170" cy="20" r="55" stroke="#FF922E" strokeOpacity="0.45" strokeWidth="1.5" strokeDasharray="4 4" />
            </svg>

            <div className="relative z-10 flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold text-[#FF922E] uppercase tracking-wider flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#FF922E]" />
                  <span>Customer Self-Service Waybill Portal</span>
                </p>
                <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight mt-1">
                  {companyVerified && company ? company.name : 'Pre-Register Your Consignment'}
                </h1>
                {companyVerified && company?.code && (
                  <p className="text-xs text-[#9EC0FF] mt-1">
                    Verified Company Code:{' '}
                    <span className="font-mono font-bold text-white">{company.code}</span>
                    {branches.length > 0 ? ` · ${branches.length} active terminal hub${branches.length === 1 ? '' : 's'}` : ''}
                  </p>
                )}
              </div>

              {onClose && !isStandalone && (
                <button
                  type="button"
                  onClick={handleIntentionalClose}
                  className="p-2 text-slate-300 hover:text-white hover:bg-white/10 rounded-xl transition-colors cursor-pointer"
                  aria-label="Close portal"
                >
                  <X className="w-5 h-5" />
                </button>
              )}
            </div>
          </div>

          {submittedWaybill ? (
            /* Success Slip */
            <div className="p-6 sm:p-8 space-y-6">
              <div className="flex items-start gap-3">
                <div className="w-11 h-11 bg-emerald-50 border border-emerald-200 text-emerald-700 rounded-xl flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-[#101C36]">Waybill Registered Successfully</h2>
                  <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                    Save or screenshot your code below and present it at the station counter.
                  </p>
                </div>
              </div>

              <div className="bg-[#EEF4FF] border border-[#C5D6F5] py-6 px-4 text-center space-y-1.5 rounded-2xl">
                <span className="text-[11px] font-bold text-[#2457D6] uppercase tracking-wider block">
                  Official Permanent Waybill Code
                </span>
                <span className="text-4xl sm:text-5xl font-mono font-bold text-[#101C36] tracking-wider block tabular-nums">
                  {submittedWaybill.code}
                </span>
                <span className="text-xs text-slate-600 block">
                  {submittedWaybill.parcelCount === 1
                    ? '6-Digit Single Parcel Code'
                    : '6-Character Multi-Parcel Code'}{' '}
                  · Awaiting Station Intake
                </span>
              </div>

              <div className="flex items-center justify-between text-xs text-slate-600 border-b border-[#DCE6FA] pb-4">
                <div className="flex items-center gap-2 font-mono font-semibold text-[#101C36]">
                  <QrCode className="w-4 h-4 text-[#2457D6]" />
                  <span>
                    STOQWISE-{company?.code || 'NET'}-{submittedWaybill.code}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 text-xs">
                <div>
                  <span className="text-slate-400 font-medium block uppercase text-[10px]">Origin (FROM)</span>
                  <span className="text-base font-bold text-[#101C36]">{submittedWaybill.fromCity}</span>
                </div>
                <div>
                  <span className="text-slate-400 font-medium block uppercase text-[10px]">Destination (TO)</span>
                  <span className="text-base font-bold text-[#101C36]">{submittedWaybill.toCity}</span>
                </div>
                <div>
                  <span className="text-slate-400 font-medium block uppercase text-[10px]">Parcel Quantity</span>
                  <span className="text-sm font-semibold text-[#101C36] tabular-nums">
                    {submittedWaybill.parcelCount} {submittedWaybill.parcelCount === 1 ? 'Parcel' : 'Parcels'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 font-medium block uppercase text-[10px]">Receiver</span>
                  <span className="text-sm font-semibold text-[#101C36]">
                    {submittedWaybill.receiverName || 'To be identified upon arrival'}
                  </span>
                </div>
              </div>

              <div className="border-t border-[#DCE6FA] pt-4 text-xs">
                <span className="text-[10px] text-slate-400 font-semibold uppercase block mb-1">
                  Declared Goods
                </span>
                <p className="text-[#101C36] font-medium">{submittedWaybill.description}</p>
              </div>

              {submittedWaybill.photos && submittedWaybill.photos.length > 0 && (
                <div className="border-t border-[#DCE6FA] pt-4 text-xs">
                  <span className="text-[10px] text-slate-400 font-semibold uppercase block mb-2">
                    Attached Photograph
                  </span>
                  <img
                    src={submittedWaybill.photos[0]}
                    alt="Parcel preview"
                    className="w-full max-h-48 object-cover rounded-xl border border-[#DCE6FA]"
                  />
                </div>
              )}

              <div className="bg-[#EEF4FF] border border-[#C5D6F5] p-4 rounded-xl text-xs text-[#101C36] space-y-1">
                <p className="font-bold flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-[#FF922E]" />
                  <span>Next Step: Bring your goods to the transport station</span>
                </p>
                <p className="text-slate-600 text-[11px] leading-relaxed">
                  Give code <strong className="font-mono text-[#2457D6]">{submittedWaybill.code}</strong> to the storekeeper to inspect your parcel, assign driver &amp; vehicle, and confirm dispatch.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={handleCopyCode}
                  className="flex items-center justify-center gap-2 h-11 bg-[#EEF4FF] hover:bg-[#DCE6FA] border border-[#C5D6F5] text-[#101C36] font-semibold rounded-xl text-xs transition-colors cursor-pointer"
                >
                  <Copy className="w-4 h-4 text-[#2457D6]" />
                  <span>{copied ? 'Copied!' : 'Copy Code'}</span>
                </button>
                <a
                  href={whatsappShareUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-center gap-2 h-11 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-xl text-xs transition-colors cursor-pointer shadow-sm"
                >
                  <Share2 className="w-4 h-4" />
                  <span>Share WhatsApp</span>
                </a>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="flex items-center justify-center gap-2 h-11 bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#1D46B8] hover:to-[#16389A] text-white font-semibold rounded-xl text-xs transition-all cursor-pointer shadow-sm"
                >
                  <Printer className="w-4 h-4" />
                  <span>Print Slip</span>
                </button>
              </div>

              <div className="text-center pt-1">
                <button
                  type="button"
                  onClick={handleReset}
                  className="text-xs text-[#2457D6] hover:underline font-semibold cursor-pointer"
                >
                  + Register Another Waybill
                </button>
              </div>
            </div>
          ) : (
            /* Waybill Registration Form — Open Hairline Flow with Numbered Steps */
            <form onSubmit={handleSubmit} className="p-6 sm:p-8 space-y-6">
              {error && (
                <div className="bg-rose-50 border border-rose-200 text-rose-800 p-3.5 rounded-xl text-xs flex items-center gap-2.5">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {/* Step 1: Carrier Code */}
              <div className="bg-[#EEF4FF]/70 border border-[#C5D6F5] rounded-2xl p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold uppercase tracking-wider text-[#101C36] flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-[#2457D6]" />
                    <span>Destination Transport Company *</span>
                  </label>
                  <span
                    className={`text-xs font-bold ${
                      companyVerified && company ? 'text-emerald-700' : 'text-[#EA7C17]'
                    }`}
                  >
                    {companyVerified && company ? 'Verified Carrier' : 'Company Code Required'}
                  </span>
                </div>

                <div className="flex flex-col sm:flex-row gap-2.5">
                  <input
                    type="text"
                    required
                    value={companyCode}
                    onChange={(e) => {
                      const val = e.target.value.toUpperCase();
                      setCompanyCode(val);
                      if (company?.code?.toUpperCase() !== val.trim()) {
                        setCompanyVerified(false);
                        setCompany(null);
                        setCompanyLookupError(null);
                      }
                    }}
                    onBlur={() => fetchCompanyDetails(companyCode)}
                    placeholder="Enter valid company code (e.g. CG-NG)"
                    className="w-full px-3.5 py-2.5 min-h-[44px] bg-white border border-[#C5D6F5] rounded-xl text-sm font-mono font-bold text-[#101C36] uppercase tracking-wider placeholder:text-slate-400 focus:border-[#2457D6] focus:outline-none focus:ring-3 focus:ring-[#2457D6]/15 flex-1"
                  />
                  <button
                    type="button"
                    onClick={() => fetchCompanyDetails(companyCode)}
                    disabled={loadingCompany || !companyCode.trim()}
                    className="px-5 h-[44px] bg-[#101C36] hover:bg-[#1A2D54] text-white font-semibold rounded-xl text-xs transition-colors shrink-0 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    {loadingCompany ? 'Verifying...' : 'Verify Code'}
                  </button>
                </div>

                <p className="text-xs text-slate-600">
                  Enter the unique Company Code provided by your carrier to route this waybill directly to their station.
                </p>

                {company && companyVerified ? (
                  <div className="p-3.5 bg-white border border-emerald-200 rounded-xl flex items-start gap-2.5 text-xs shadow-2xs">
                    <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold text-[#101C36] text-sm">{company.name}</p>
                      <p className="text-slate-600 text-xs mt-0.5">
                        {company.state} · {company.address}
                        {company.contactPhone ? ` · ${company.contactPhone}` : ''}
                      </p>
                    </div>
                  </div>
                ) : companyLookupError ? (
                  <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                      <span>{companyLookupError}</span>
                    </div>
                    {onRegisterCompany && (
                      <button
                        type="button"
                        onClick={handleIntentionalRegisterCompany}
                        className="text-xs font-semibold text-[#2457D6] hover:underline shrink-0 cursor-pointer"
                      >
                        Register Company &rarr;
                      </button>
                    )}
                  </div>
                ) : null}
              </div>

              {/* Step 2: Interstate Route */}
              <div className="pt-2 space-y-3">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#101C36] flex items-center gap-2">
                  <span className="w-5 h-5 rounded-md bg-[#2457D6] text-white inline-flex items-center justify-center font-mono text-[11px]">
                    1
                  </span>
                  <span>Interstate Transport Route *</span>
                </h2>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">
                      Sending Station (FROM) *
                    </label>
                    <input
                      type="text"
                      required
                      value={fromCity}
                      onChange={(e) => setFromCity(e.target.value)}
                      placeholder="e.g. Aba, Onitsha, Lagos"
                      className={FIELD_CLASS}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">
                      Destination Station (TO) *
                    </label>
                    <input
                      type="text"
                      required
                      value={toCity}
                      onChange={(e) => setToCity(e.target.value)}
                      placeholder="e.g. Lagos, Kano, Abuja"
                      className={FIELD_CLASS}
                    />
                  </div>
                </div>

                <div className="pt-1">
                  <span className="text-[11px] text-slate-500 font-medium block mb-1.5">
                    Popular hubs (click to set):
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {COMMON_HUBS.map((hub) => (
                      <button
                        key={hub}
                        type="button"
                        onClick={() => {
                          if (!fromCity) setFromCity(hub);
                          else setToCity(hub);
                        }}
                        className="px-2.5 py-1 bg-[#EEF4FF] hover:bg-[#DCE6FA] text-[#101C36] hover:text-[#2457D6] border border-[#C5D6F5] rounded-lg text-xs font-medium transition-colors cursor-pointer"
                      >
                        {hub}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Step 3: Goods & Package Quantity */}
              <div className="pt-6 border-t border-[#DCE6FA] space-y-3">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#101C36] flex items-center gap-2">
                  <span className="w-5 h-5 rounded-md bg-[#2457D6] text-white inline-flex items-center justify-center font-mono text-[11px]">
                    2
                  </span>
                  <span>Goods &amp; Package Quantity *</span>
                </h2>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-1">
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">
                      Number of Parcels *
                    </label>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      required
                      value={parcelCount}
                      onChange={(e) => setParcelCount(e.target.value)}
                      placeholder="e.g. 1, 2, 5"
                      className={`${FIELD_CLASS} font-bold tabular-nums`}
                    />
                    <span className="text-[11px] text-slate-500 mt-1 block">
                      {parcelCount === '1'
                        ? '6-digit numeric code'
                        : Number(parcelCount) > 1
                        ? '6-character multi-parcel code'
                        : '6-character permanent waybill code'}
                    </span>
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">
                      Description of Goods *
                    </label>
                    <input
                      type="text"
                      required
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="e.g. 3 cartons of motor spare parts, 1 bag shoes"
                      className={FIELD_CLASS}
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                    Parcel Photograph (Optional)
                  </label>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={photoProcessing}
                      onClick={() => triggerFilePicker(cameraInputRef)}
                      className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] bg-[#EEF4FF] border border-[#C5D6F5] hover:bg-[#DCE6FA] rounded-xl text-xs font-semibold text-[#101C36] cursor-pointer transition-colors disabled:opacity-60"
                    >
                      {photoProcessing ? (
                        <Loader2 className="w-4 h-4 text-[#2457D6] animate-spin" />
                      ) : (
                        <Camera className="w-4 h-4 text-[#2457D6]" />
                      )}
                      <span>{photoProcessing ? 'Processing...' : 'Take Photo'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={photoProcessing}
                      onClick={() => triggerFilePicker(galleryInputRef)}
                      className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] bg-white border border-[#C5D6F5] hover:bg-[#EEF4FF] rounded-xl text-xs font-semibold text-[#101C36] cursor-pointer transition-colors disabled:opacity-60"
                    >
                      <ImageIcon className="w-4 h-4 text-[#2457D6]" />
                      <span>{photoBase64 ? 'Change Photo' : 'Choose Photo'}</span>
                    </button>
                    <input
                      ref={cameraInputRef}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={handlePhotoSelect}
                      className="hidden"
                    />
                    <input
                      ref={galleryInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handlePhotoSelect}
                      className="hidden"
                    />
                    {photoBase64 && (
                      <div className="flex items-center gap-2">
                        <img
                          src={photoBase64}
                          alt="Thumbnail"
                          className="w-10 h-10 object-cover rounded-xl border border-[#C5D6F5]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            savedScrollTopRef.current = readCurrentScrollTop();
                            pendingScrollRestoreRef.current = true;
                            setPhotoBase64(null);
                          }}
                          className="text-xs text-rose-700 hover:underline font-medium cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Step 4: Optional Contact Details */}
              <div className="pt-6 border-t border-[#DCE6FA] space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-[#101C36] flex items-center gap-2">
                    <span className="w-5 h-5 rounded-md bg-[#FF922E] text-white inline-flex items-center justify-center font-mono text-[11px]">
                      3
                    </span>
                    <span>Contact Details (Optional)</span>
                  </h2>
                  <span className="text-xs text-slate-500">Can be verified at counter</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">Sender Name</label>
                    <input
                      type="text"
                      value={senderName}
                      onChange={(e) => setSenderName(e.target.value)}
                      placeholder="e.g. Alhaji Dangote Trading"
                      className={FIELD_CLASS}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">Sender Phone</label>
                    <input
                      type="tel"
                      value={senderPhone}
                      onChange={(e) => setSenderPhone(e.target.value)}
                      placeholder="e.g. 0803 123 4567"
                      className={FIELD_CLASS}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">Receiver Name</label>
                    <input
                      type="text"
                      value={receiverName}
                      onChange={(e) => setReceiverName(e.target.value)}
                      placeholder="e.g. Chiamaka Obi"
                      className={FIELD_CLASS}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">Receiver Phone</label>
                    <input
                      type="tel"
                      value={receiverPhone}
                      onChange={(e) => setReceiverPhone(e.target.value)}
                      placeholder="e.g. 0806 222 3300"
                      className={FIELD_CLASS}
                    />
                  </div>
                </div>
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full min-h-[50px] py-3 bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#1D46B8] hover:to-[#16389A] text-white font-semibold rounded-xl shadow-md shadow-[#2457D6]/20 transition-all disabled:opacity-50 text-sm sm:text-base flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>{submitting ? 'Generating Waybill Code...' : 'Generate Permanent Waybill Code'}</span>
                  <ArrowRight className="w-4 h-4 text-[#FF922E]" />
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      {isStandalone && <Footer className="mt-10 w-full" />}
    </div>
  );
};
