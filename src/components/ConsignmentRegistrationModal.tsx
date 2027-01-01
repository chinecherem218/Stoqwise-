import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { useSync } from '../context/SyncContext';
import { useAuth } from '../context/AuthContext';
import { Consignment, Driver } from '../types';
import { generateConsignmentPDF } from '../utils/exportUtils';
import { compressImageFile } from '../utils/imageUtils';
import {
  createEmptyScanFields,
  type ScanCoreResult,
  type ScanWaybillFields,
} from '../scanCore/types';
import {
  CONSIGNMENT_DRAFT_FIELDS_KEY,
  CONSIGNMENT_DRAFT_MEDIA_KEY,
  CONSIGNMENT_MODAL_OPEN_KEY,
  clearDraftMedia,
  loadDraftMedia,
  readSessionJson,
  removeSessionKey,
  saveDraftMedia,
  writeSessionJson,
} from '../utils/formDraftStorage';
import {
  X,
  Upload,
  Camera,
  Image as ImageIcon,
  Trash2,
  AlertTriangle,
  CheckCircle,
  Clock,
  CreditCard,
  Printer,
  Check,
  Loader2,
} from 'lucide-react';
import { ModalPortal } from './ModalPortal';
import { WaybillScannerV2 } from './WaybillScannerV2';

interface ConsignmentRegistrationModalProps {
  isOpen: boolean;
  onClose: (returnToDashboard?: boolean) => void;
  onSuccess?: () => void;
}

interface ConsignmentDraftFields {
  senderName: string;
  senderPhone: string;
  receiverName: string;
  receiverPhone: string;
  driverName: string;
  driverPhone: string;
  vehicleNumber: string;
  fromCity: string;
  toCity: string;
  driverLookupStatus: 'idle' | 'checking' | 'matched' | 'unregistered';
  matchedDriver: Driver | null;
  saveDriverToFleet: boolean;
  parcelCount: number;
  storageLocation: string;
  description: string;
  branchId: string;
  waybillPaymentStatus: 'paid' | 'not_paid' | '';
  waybillPrice: string;
  storekeepingPaymentStatus: 'paid' | 'not_paid' | '';
  storekeepingPrice: string;
  isDamaged: boolean;
  damageNotes: string;
  scrollTop: number;
}

interface ConsignmentDraftMedia {
  photos: string[];
  damagePhotos: string[];
}

export const ConsignmentRegistrationModal: React.FC<ConsignmentRegistrationModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
}) => {
  const { user, company, savePreferredBranch } = useAuth();
  const { registerConsignment, lookupDriverByMotor, branches, drivers, vehicles, isOnline } = useSync();

  const initialDraft = readSessionJson<Partial<ConsignmentDraftFields>>(CONSIGNMENT_DRAFT_FIELDS_KEY);

  const [senderName, setSenderName] = useState(() => initialDraft?.senderName ?? '');
  const [senderPhone, setSenderPhone] = useState(() => initialDraft?.senderPhone ?? '');
  const [receiverName, setReceiverName] = useState(() => initialDraft?.receiverName ?? '');
  const [receiverPhone, setReceiverPhone] = useState(() => initialDraft?.receiverPhone ?? '');

  const [driverName, setDriverName] = useState(() => initialDraft?.driverName ?? '');
  const [driverPhone, setDriverPhone] = useState(() => initialDraft?.driverPhone ?? '');
  const [vehicleNumber, setVehicleNumber] = useState(() => initialDraft?.vehicleNumber ?? '');
  const [fromCity, setFromCity] = useState(() => initialDraft?.fromCity ?? '');
  const [toCity, setToCity] = useState(() => initialDraft?.toCity ?? '');
  const [driverLookupStatus, setDriverLookupStatus] = useState<
    'idle' | 'checking' | 'matched' | 'unregistered'
  >(() =>
    initialDraft?.driverLookupStatus === 'checking'
      ? 'idle'
      : initialDraft?.driverLookupStatus ?? 'idle'
  );
  const [matchedDriver, setMatchedDriver] = useState<Driver | null>(
    () => initialDraft?.matchedDriver ?? null
  );
  const [driverLookupError, setDriverLookupError] = useState<string | null>(null);
  const [saveDriverToFleet, setSaveDriverToFleet] = useState(
    () => initialDraft?.saveDriverToFleet ?? true
  );

  const [parcelCount, setParcelCount] = useState<number>(() =>
    typeof initialDraft?.parcelCount === 'number' && initialDraft.parcelCount >= 1
      ? initialDraft.parcelCount
      : 1
  );
  const [storageLocation, setStorageLocation] = useState(
    () => initialDraft?.storageLocation ?? 'Front Shelf A1'
  );
  const [description, setDescription] = useState(() => initialDraft?.description ?? '');
  const [branchId, setBranchId] = useState(
    () =>
      initialDraft?.branchId ||
      user?.preferredBranchId ||
      user?.branchId ||
      branches[0]?.id ||
      ''
  );

  const [waybillPaymentStatus, setWaybillPaymentStatus] = useState<'paid' | 'not_paid' | ''>(
    () => initialDraft?.waybillPaymentStatus ?? ''
  );
  const [waybillPrice, setWaybillPrice] = useState<string>(() => initialDraft?.waybillPrice ?? '');
  const [storekeepingPaymentStatus, setStorekeepingPaymentStatus] = useState<
    'paid' | 'not_paid' | ''
  >(() => initialDraft?.storekeepingPaymentStatus ?? '');
  const [storekeepingPrice, setStorekeepingPrice] = useState<string>(
    () => initialDraft?.storekeepingPrice ?? ''
  );

  const [photos, setPhotos] = useState<string[]>([]);
  const [isDamaged, setIsDamaged] = useState(() => Boolean(initialDraft?.isDamaged));
  const [damageNotes, setDamageNotes] = useState(() => initialDraft?.damageNotes ?? '');
  const [damagePhotos, setDamagePhotos] = useState<string[]>([]);
  const [photoProcessing, setPhotoProcessing] = useState(false);

  const [isScanningWaybill, setIsScanningWaybill] = useState(false);
  const [scannerResetSignal, setScannerResetSignal] = useState(0);
  const [uncertainFields, setUncertainFields] = useState<string[]>([]);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successCode, setSuccessCode] = useState<string | null>(null);
  const [savedOffline, setSavedOffline] = useState(false);
  const [registeredRecord, setRegisteredRecord] = useState<Consignment | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const savedScrollTopRef = useRef<number>(
    typeof initialDraft?.scrollTop === 'number' ? initialDraft.scrollTop : 0
  );
  const pendingScrollRestoreRef = useRef<boolean>(false);
  const mediaHydratedRef = useRef<boolean>(false);
  const submittingRef = useRef<boolean>(false);
  const pendingClientOpIdRef = useRef<string>(`op_cng_${Date.now()}_${Math.floor(Math.random() * 10000)}`);

  const parcelCameraInputRef = useRef<HTMLInputElement | null>(null);
  const parcelGalleryInputRef = useRef<HTMLInputElement | null>(null);
  const damageCameraInputRef = useRef<HTMLInputElement | null>(null);
  const damageGalleryInputRef = useRef<HTMLInputElement | null>(null);

  const persistFieldsNow = useCallback(
    (scrollOverride?: number) => {
      if (!isOpen || successCode) return;
      const scrollTop =
        typeof scrollOverride === 'number'
          ? scrollOverride
          : scrollContainerRef.current?.scrollTop ?? savedScrollTopRef.current;
      savedScrollTopRef.current = scrollTop;
      const snapshot: ConsignmentDraftFields = {
        senderName,
        senderPhone,
        receiverName,
        receiverPhone,
        driverName,
        driverPhone,
        vehicleNumber,
        fromCity,
        toCity,
        driverLookupStatus: driverLookupStatus === 'checking' ? 'idle' : driverLookupStatus,
        matchedDriver,
        saveDriverToFleet,
        parcelCount,
        storageLocation,
        description,
        branchId,
        waybillPaymentStatus,
        waybillPrice,
        storekeepingPaymentStatus,
        storekeepingPrice,
        isDamaged,
        damageNotes,
        scrollTop,
      };
      writeSessionJson(CONSIGNMENT_DRAFT_FIELDS_KEY, snapshot);
    },
    [
      isOpen,
      successCode,
      senderName,
      senderPhone,
      receiverName,
      receiverPhone,
      driverName,
      driverPhone,
      vehicleNumber,
      fromCity,
      toCity,
      driverLookupStatus,
      matchedDriver,
      saveDriverToFleet,
      parcelCount,
      storageLocation,
      description,
      branchId,
      waybillPaymentStatus,
      waybillPrice,
      storekeepingPaymentStatus,
      storekeepingPrice,
      isDamaged,
      damageNotes,
    ]
  );

  const clearPersistedDraft = useCallback(() => {
    removeSessionKey(CONSIGNMENT_DRAFT_FIELDS_KEY);
    void clearDraftMedia(CONSIGNMENT_DRAFT_MEDIA_KEY);
  }, []);

  const writeExtractedDraftToSession = useCallback(
    (draft: ScanWaybillFields) => {
      if (!isOpen || successCode) return;
      const snapshot: ConsignmentDraftFields = {
        senderName: draft.senderName,
        senderPhone: draft.senderPhone,
        receiverName: draft.receiverName,
        receiverPhone: draft.receiverPhone,
        driverName: draft.driverName,
        driverPhone: draft.driverPhone,
        vehicleNumber: draft.vehicleNumber,
        fromCity: draft.fromCity,
        toCity: draft.toCity,
        driverLookupStatus: 'idle',
        matchedDriver: null,
        saveDriverToFleet,
        parcelCount: draft.parcelCount,
        storageLocation,
        description: draft.description,
        branchId,
        waybillPaymentStatus: draft.waybillPaymentStatus,
        waybillPrice: draft.waybillPrice,
        storekeepingPaymentStatus: draft.storekeepingPaymentStatus,
        storekeepingPrice: draft.storekeepingPrice,
        isDamaged,
        damageNotes,
        scrollTop: savedScrollTopRef.current,
      };
      writeSessionJson(CONSIGNMENT_DRAFT_FIELDS_KEY, snapshot);
    },
    [isOpen, successCode, saveDriverToFleet, storageLocation, branchId, isDamaged, damageNotes]
  );

  const handleWaybillScanResult = useCallback(
    (result: ScanCoreResult) => {
      const d = result.extracted;
      // Each scan resets scanned fields cleanly so previous waybill values never leak across parcels
      setError(null);
      setSenderName(d.senderName);
      setSenderPhone(d.senderPhone);
      setReceiverName(d.receiverName);
      setReceiverPhone(d.receiverPhone);
      setFromCity(d.fromCity);
      setToCity(d.toCity);
      setDriverName(d.driverName);
      setDriverPhone(d.driverPhone);
      setVehicleNumber(d.vehicleNumber);
      setDriverLookupStatus('idle');
      setMatchedDriver(null);
      setDriverLookupError(null);
      setParcelCount(d.parcelCount >= 1 ? d.parcelCount : 1);
      setDescription(d.description);
      setWaybillPaymentStatus(d.waybillPaymentStatus);
      setWaybillPrice(d.waybillPaymentStatus === 'paid' ? '' : d.waybillPrice);
      setStorekeepingPaymentStatus(d.storekeepingPaymentStatus);
      setStorekeepingPrice(d.storekeepingPaymentStatus === 'paid' ? '' : d.storekeepingPrice);
      setUncertainFields(result.uncertainFields);
      pendingScrollRestoreRef.current = true;
      writeExtractedDraftToSession(d);
    },
    [writeExtractedDraftToSession]
  );

  const resetFormState = useCallback(() => {
    setScannerResetSignal((n) => n + 1);
    setIsScanningWaybill(false);
    pendingClientOpIdRef.current = `op_cng_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
    setSuccessCode(null);
    setSavedOffline(false);
    setRegisteredRecord(null);
    setError(null);
    const blank = createEmptyScanFields();
    setSenderName(blank.senderName);
    setSenderPhone(blank.senderPhone);
    setReceiverName(blank.receiverName);
    setReceiverPhone(blank.receiverPhone);
    setFromCity(blank.fromCity);
    setToCity(blank.toCity);
    setDriverName(blank.driverName);
    setDriverPhone(blank.driverPhone);
    setVehicleNumber(blank.vehicleNumber);
    setDriverLookupStatus('idle');
    setMatchedDriver(null);
    setDriverLookupError(null);
    setSaveDriverToFleet(true);
    setParcelCount(blank.parcelCount);
    setStorageLocation('Front Shelf A1');
    setDescription(blank.description);
    setBranchId(user?.preferredBranchId || user?.branchId || branches[0]?.id || '');
    setPhotos([]);
    setIsDamaged(false);
    setDamageNotes('');
    setDamagePhotos([]);
    setWaybillPaymentStatus(blank.waybillPaymentStatus);
    setWaybillPrice(blank.waybillPrice);
    setStorekeepingPaymentStatus(blank.storekeepingPaymentStatus);
    setStorekeepingPrice(blank.storekeepingPrice);
    setUncertainFields([]);
    savedScrollTopRef.current = 0;
  }, [user?.preferredBranchId, user?.branchId, branches]);

  // Restore saved backend preferred branch and fall back cleanly if deleted or inaccessible
  useEffect(() => {
    if (branches.length === 0) return;
    const isValidInCompany = (id?: string | null) =>
      Boolean(id && branches.some((b) => b.id === id && b.status !== 'inactive'));
    const canAccess = (id?: string | null) => {
      if (!isValidInCompany(id)) return false;
      if (user?.role === 'admin' || user?.permissions?.canAccessAllBranches) return true;
      return !user?.branchId || user.branchId === id;
    };

    const preferredValid = canAccess(user?.preferredBranchId) ? user!.preferredBranchId! : null;
    const currentValid = canAccess(branchId);

    if (!currentValid) {
      const nextFallback =
        preferredValid ||
        (canAccess(user?.branchId) ? user!.branchId! : null) ||
        branches.find((b) => b.isHeadquarters && canAccess(b.id))?.id ||
        branches.find((b) => canAccess(b.id))?.id ||
        branches[0]?.id ||
        '';
      if (nextFallback && nextFallback !== branchId) {
        setBranchId(nextFallback);
      }
    } else if (preferredValid && !initialDraft?.branchId && branchId !== preferredValid && !isOpen) {
      setBranchId(preferredValid);
    }
  }, [branchId, user?.preferredBranchId, user?.branchId, user?.role, user?.permissions?.canAccessAllBranches, branches, isOpen]);

  // Hydrate persisted media from IndexedDB when modal opens (survives mobile camera handoff)
  useEffect(() => {
    if (!isOpen) {
      mediaHydratedRef.current = false;
      return;
    }
    let cancelled = false;
    loadDraftMedia<ConsignmentDraftMedia>(CONSIGNMENT_DRAFT_MEDIA_KEY).then((media) => {
      if (cancelled) return;
      if (media) {
        if (Array.isArray(media.photos) && media.photos.length > 0) {
          setPhotos((prev) => (prev.length > 0 ? prev : media.photos));
        }
        if (Array.isArray(media.damagePhotos) && media.damagePhotos.length > 0) {
          setDamagePhotos((prev) => (prev.length > 0 ? prev : media.damagePhotos));
        }
      }
      mediaHydratedRef.current = true;
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  // Restore exact scrollTop when reopening after an interrupted session
  useEffect(() => {
    if (!isOpen || !scrollContainerRef.current) return;
    if (savedScrollTopRef.current > 0) {
      const targetTop = savedScrollTopRef.current;
      requestAnimationFrame(() => {
        if (scrollContainerRef.current) {
          scrollContainerRef.current.scrollTop = targetTop;
        }
      });
    }
  }, [isOpen]);

  // Persist scalar/text fields continuously while form is active
  useEffect(() => {
    persistFieldsNow();
  }, [persistFieldsNow]);

  // Persist photos asynchronously in IndexedDB
  useEffect(() => {
    if (!isOpen || successCode || !mediaHydratedRef.current) return;
    void saveDraftMedia<ConsignmentDraftMedia>(CONSIGNMENT_DRAFT_MEDIA_KEY, {
      photos,
      damagePhotos,
    });
  }, [isOpen, successCode, photos, damagePhotos]);

  // Preserve scroll position across async photo/scan state updates
  useLayoutEffect(() => {
    if (pendingScrollRestoreRef.current && scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = savedScrollTopRef.current;
      pendingScrollRestoreRef.current = false;
    }
  }, [photos, damagePhotos, isScanningWaybill, photoProcessing]);

  const handleModalScroll = () => {
    if (!scrollContainerRef.current) return;
    savedScrollTopRef.current = scrollContainerRef.current.scrollTop;
    persistFieldsNow(scrollContainerRef.current.scrollTop);
  };

  const triggerFilePicker = (inputRef: React.RefObject<HTMLInputElement | null>) => {
    const el = inputRef.current;
    if (!el) return;
    if (scrollContainerRef.current) {
      savedScrollTopRef.current = scrollContainerRef.current.scrollTop;
    }
    persistFieldsNow(savedScrollTopRef.current);
    el.value = '';
    el.click();
  };

  const handleIntentionalClose = (e?: React.MouseEvent) => {
    e?.preventDefault();
    e?.stopPropagation();
    clearPersistedDraft();
    removeSessionKey(CONSIGNMENT_MODAL_OPEN_KEY);
    resetFormState();
    // Always return to the main dashboard when closing/cancelling registration or after generating a receipt/code
    onClose(true);
  };

  if (!isOpen) return null;

  const handleMotorNumberChange = (nextValue: string) => {
    const upper = nextValue.toUpperCase();
    setVehicleNumber(upper);
    setDriverLookupError(null);
    if (driverLookupStatus === 'matched') {
      setDriverName('');
      setDriverPhone('');
    }
    if (driverLookupStatus !== 'idle') {
      setDriverLookupStatus('idle');
      setMatchedDriver(null);
    }
  };

  const handleConfirmMotorNumber = async () => {
    const cleanMotor = vehicleNumber.trim().toUpperCase();
    setDriverLookupError(null);
    if (!cleanMotor) {
      setDriverLookupError("Please enter the driver's motor number before confirming.");
      return;
    }

    setDriverLookupStatus('checking');
    const result = await lookupDriverByMotor(cleanMotor);

    if (result.error) {
      setDriverLookupStatus('idle');
      setMatchedDriver(null);
      setDriverLookupError(result.error);
      return;
    }

    if (result.matched && result.driver) {
      setMatchedDriver(result.driver);
      setDriverName(result.driver.fullName);
      setDriverPhone(result.driver.phoneNumber || '');
      setDriverLookupStatus('matched');
    } else {
      if (matchedDriver) {
        setDriverName('');
        setDriverPhone('');
      }
      setMatchedDriver(null);
      setDriverLookupStatus('unregistered');
    }
  };

  const handleSelectExistingDriver = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const dId = e.target.value;
    if (!dId) return;
    const found = drivers.find((d) => d.id === dId);
    if (found) {
      setDriverName(found.fullName);
      setDriverPhone(found.phoneNumber);
      if (found.motorNumber) {
        setVehicleNumber(found.motorNumber);
      }
      setMatchedDriver(found);
      setDriverLookupStatus('matched');
      setDriverLookupError(null);
    }
  };

  const handleSelectExistingVehicle = async (e: React.ChangeEvent<HTMLSelectElement>) => {
    const vId = e.target.value;
    if (!vId) return;
    const found = vehicles.find((v) => v.id === vId);
    if (found) {
      setVehicleNumber(found.vehicleNumber);
      setDriverLookupError(null);
      if (found.driverId) {
        const d = drivers.find((drv) => drv.id === found.driverId);
        if (d) {
          setDriverName(d.fullName);
          setDriverPhone(d.phoneNumber);
          setMatchedDriver(d);
          setDriverLookupStatus('matched');
          return;
        }
      }
      setDriverLookupStatus('checking');
      const res = await lookupDriverByMotor(found.vehicleNumber);
      if (res.matched && res.driver) {
        setDriverName(res.driver.fullName);
        setDriverPhone(res.driver.phoneNumber || '');
        setMatchedDriver(res.driver);
        setDriverLookupStatus('matched');
      } else {
        setMatchedDriver(null);
        setDriverLookupStatus('unregistered');
      }
    }
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>, isDamagePhoto = false) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    if (scrollContainerRef.current) {
      savedScrollTopRef.current = scrollContainerRef.current.scrollTop;
    }

    const fileList = Array.from(files);
    e.target.value = '';
    setPhotoProcessing(true);

    try {
      const compressedList = await Promise.all(
        fileList.map((file) => compressImageFile(file, 1000, 0.72))
      );
      const validPhotos = compressedList.filter(Boolean);
      if (validPhotos.length === 0) return;

      pendingScrollRestoreRef.current = true;
      if (isDamagePhoto) {
        setDamagePhotos((prev) => {
          const next = [...prev, ...validPhotos];
          void saveDraftMedia<ConsignmentDraftMedia>(CONSIGNMENT_DRAFT_MEDIA_KEY, {
            photos,
            damagePhotos: next,
          });
          return next;
        });
      } else {
        setPhotos((prev) => {
          const next = [...prev, ...validPhotos];
          void saveDraftMedia<ConsignmentDraftMedia>(CONSIGNMENT_DRAFT_MEDIA_KEY, {
            photos: next,
            damagePhotos,
          });
          return next;
        });
      }
    } finally {
      pendingScrollRestoreRef.current = true;
      setPhotoProcessing(false);
    }
  };

  const removePhoto = (index: number, isDamagePhoto = false) => {
    if (scrollContainerRef.current) {
      savedScrollTopRef.current = scrollContainerRef.current.scrollTop;
    }
    pendingScrollRestoreRef.current = true;
    if (isDamagePhoto) {
      setDamagePhotos((prev) => prev.filter((_, i) => i !== index));
    } else {
      setPhotos((prev) => prev.filter((_, i) => i !== index));
    }
  };

  const isFieldUncertain = (field: string) => uncertainFields.includes(field);
  const clearFieldUncertainty = (field: string) => {
    if (uncertainFields.includes(field)) {
      setUncertainFields((prev) => prev.filter((f) => f !== field));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || submittingRef.current) return;
    setError(null);

    if (parcelCount < 1) {
      setError('Parcel count must be at least 1.');
      return;
    }

    if (waybillPrice.trim() && !waybillPaymentStatus) {
      setError('Please select PAID or NOT PAID for Waybill Price (or click Clear).');
      return;
    }
    if (waybillPaymentStatus === 'not_paid' && (!waybillPrice.trim() || isNaN(Number(waybillPrice)) || Number(waybillPrice) < 0)) {
      setError('Please enter a valid numeric amount for Waybill Price, or choose PAID / clear selection.');
      return;
    }
    if (storekeepingPrice.trim() && !storekeepingPaymentStatus) {
      setError('Please select PAID or NOT PAID for Storekeeping Price (or click Clear).');
      return;
    }
    if (storekeepingPaymentStatus === 'not_paid' && (!storekeepingPrice.trim() || isNaN(Number(storekeepingPrice)) || Number(storekeepingPrice) < 0)) {
      setError('Please enter a valid numeric amount for Storekeeping Price, or choose PAID / clear selection.');
      return;
    }

    submittingRef.current = true;
    setLoading(true);

    try {
      const payload = {
        senderName: senderName.trim() || 'Walk-in Consignor',
        senderPhone: senderPhone.trim() || '',
        receiverName: receiverName.trim() || 'Unspecified Receiver',
        receiverPhone: receiverPhone.trim() || '',
        fromCity: fromCity.trim(),
        toCity: toCity.trim(),
        driverName: driverName.trim(),
        driverPhone: driverPhone.trim(),
        vehicleNumber: vehicleNumber.trim().toUpperCase(),
        branchId: branchId || user?.branchId || branches[0]?.id,
        parcelCount: Math.floor(parcelCount),
        storageLocation: storageLocation.trim() || 'Storehouse Floor',
        description: description.trim(),
        photos,
        isDamaged,
        damageNotes: isDamaged ? damageNotes : '',
        damagePhotos: isDamaged ? damagePhotos : [],
        waybillPaymentStatus: waybillPaymentStatus || undefined,
        waybillPrice: waybillPaymentStatus === 'not_paid' && waybillPrice.trim() ? Number(waybillPrice) : undefined,
        storekeepingPaymentStatus: storekeepingPaymentStatus || undefined,
        storekeepingPrice: storekeepingPaymentStatus === 'not_paid' && storekeepingPrice.trim() ? Number(storekeepingPrice) : undefined,
        saveDriverToFleet: driverLookupStatus === 'matched' ? true : saveDriverToFleet,
        clientOpId: pendingClientOpIdRef.current,
      };

      const result = await registerConsignment(payload);

      if (!result.success) {
        setError(result.error || 'Failed to register consignment');
        return;
      }

      pendingClientOpIdRef.current = `op_cng_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
      clearPersistedDraft();
      setSavedOffline(Boolean(result.offlineQueued));
      setSuccessCode(result.consignment?.code || 'ALLOCATED');
      setRegisteredRecord(result.consignment || null);
      if (onSuccess) onSuccess();
    } catch (err: any) {
      setError(err.message || 'An unexpected error occurred during registration');
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  };

  const handleResetAndNew = () => {
    clearPersistedDraft();
    resetFormState();
  };

  const inputClass =
    'w-full px-3.5 py-2.5 min-h-[42px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm text-[#101C36] placeholder:text-[#5C6F91] focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-2 focus:ring-[#2457D6]/20 transition-all';

  return (
    <ModalPortal closeOnEscape={false} onClose={() => handleIntentionalClose()}>
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className="fixed inset-0 z-[100] overflow-hidden bg-[#0B152A]/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="bg-white rounded-none sm:rounded-3xl shadow-2xl max-w-2xl w-full overflow-hidden border-0 sm:border border-[#C5D6F5] h-[100dvh] sm:h-auto sm:max-h-[90dvh] flex flex-col"
        >
        {/* Deep Navy Architectural Modal Header */}
        <div className="bg-stoq-navy-mesh text-white px-5 sm:px-6 py-4 sm:py-5 flex items-center justify-between border-b border-white/10 shrink-0">
          <div>
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-[#FF922E]" />
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#C5D6F5]">
                Station Parcel Intake
              </span>
            </div>
            <h2 className="text-lg sm:text-xl font-bold text-white mt-0.5 tracking-tight">
              Register Consignment
            </h2>
          </div>
          <button
            type="button"
            onClick={handleIntentionalClose}
            className="text-[#C5D6F5] hover:text-white p-2 rounded-xl hover:bg-white/10 transition-colors cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div
          ref={scrollContainerRef}
          onScroll={handleModalScroll}
          className="p-4 sm:p-6 overflow-y-auto overflow-x-hidden flex-1 min-h-0 overscroll-contain touch-pan-y bg-white"
        >
          {successCode ? (
            <div className="text-center py-6 space-y-5 animate-stoq-fade">
              <div className="w-14 h-14 bg-emerald-50 border border-emerald-200 text-emerald-700 rounded-2xl flex items-center justify-center mx-auto">
                <CheckCircle className="w-7 h-7" />
              </div>
              {(() => {
                const isTempOffline = !isOnline || savedOffline || successCode.startsWith('TEMP-');
                return (
                  <>
                    <div>
                      <h3 className="text-xl font-bold text-[#101C36]">
                        {isTempOffline ? 'Waybill Saved Offline' : 'Consignment Registered Successfully'}
                      </h3>
                      <p className="text-[#5C6F91] text-xs sm:text-sm mt-1">
                        {isTempOffline
                          ? 'Temporary Local Reference — Converts Automatically When Online'
                          : 'Permanent Consignment Waybill Code Generated'}
                      </p>
                    </div>

                    <div className={`inline-block px-8 py-4 rounded-2xl shadow-xs border ${isTempOffline ? 'bg-amber-50 border-amber-200' : 'bg-[#EEF4FF] border-[#C5D6F5]'}`}>
                      <span className={`font-mono text-3xl font-bold tracking-widest tabular-nums ${isTempOffline ? 'text-amber-700' : 'text-[#2457D6]'}`}>
                        {successCode}
                      </span>
                    </div>

                    {isTempOffline && (
                      <div className="bg-amber-50 text-amber-900 border border-amber-200 p-3.5 rounded-xl text-xs max-w-md mx-auto leading-relaxed">
                        <p className="font-semibold">Temporary Offline Reference</p>
                        <p className="mt-1">
                          Saved safely on this device as <strong>{successCode}</strong>. As soon as your internet connection returns, STOQWISE will automatically sync this waybill and assign a permanent unique 6-character code based on the parcel count.
                        </p>
                      </div>
                    )}
                  </>
                );
              })()}

              <div className="flex flex-wrap justify-center gap-2.5 pt-3">
                {registeredRecord && company && (
                  <button
                    type="button"
                    onClick={() => generateConsignmentPDF(registeredRecord, company)}
                    className="px-4 h-10 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-semibold text-xs sm:text-sm inline-flex items-center gap-2 transition-colors cursor-pointer shadow-xs"
                  >
                    <Printer className="w-4 h-4" />
                    <span>Print / Download Receipt</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleResetAndNew}
                  className="px-4 h-10 bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#1D46B8] hover:to-[#101C36] text-white rounded-xl font-semibold text-xs sm:text-sm transition-all cursor-pointer shadow-xs"
                >
                  Register Another
                </button>
                <button
                  type="button"
                  onClick={handleIntentionalClose}
                  className="px-4 h-10 bg-[#EEF4FF] hover:bg-[#DCE6FA] border border-[#C5D6F5] text-[#101C36] rounded-xl font-semibold text-xs sm:text-sm transition-colors cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-6">
              {error && (
                <div className="bg-rose-50 border border-rose-200 text-rose-800 px-4 py-3 rounded-xl text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {!isOnline && (
                <div className="bg-amber-50 border border-amber-200 text-amber-800 px-4 py-2.5 rounded-xl text-xs flex items-center gap-2">
                  <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>
                    <strong>Offline Mode:</strong> Saved locally and synced automatically once connection returns.
                  </span>
                </div>
              )}

              {company?.aiScannerEnabled !== false && user && (
                <WaybillScannerV2
                  userId={user.id}
                  companyId={user.companyId}
                  userEmail={user.email}
                  isOpen={isOpen}
                  resetSignal={scannerResetSignal}
                  onScanResult={handleWaybillScanResult}
                  onScanningChange={setIsScanningWaybill}
                  onBeforeOpenGallery={() => {
                    if (scrollContainerRef.current) {
                      savedScrollTopRef.current = scrollContainerRef.current.scrollTop;
                    }
                    persistFieldsNow(savedScrollTopRef.current);
                  }}
                />
              )}

              {/* Branch & Shelf Location */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                    Receiving Branch
                  </label>
                  <select
                    value={branchId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setBranchId(nextId);
                      if (nextId) {
                        void savePreferredBranch(nextId);
                      }
                    }}
                    className={inputClass}
                  >
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} [{b.code}]
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                    Storage Shelf / Bay
                  </label>
                  <input
                    type="text"
                    value={storageLocation}
                    onChange={(e) => setStorageLocation(e.target.value)}
                    placeholder="e.g. Front shelf A2, Bay 4"
                    className={inputClass}
                  />
                </div>
              </div>

              {/* Optional Origin & Destination Route */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                    Origin Location <span className="text-[11px] font-normal text-[#5C6F91]">(Optional)</span>
                    {isFieldUncertain('fromCity') && (
                      <span className="ml-1.5 text-[10px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">
                        Verify scanned text
                      </span>
                    )}
                  </label>
                  <input
                    type="text"
                    value={fromCity}
                    onChange={(e) => {
                      setFromCity(e.target.value);
                      clearFieldUncertainty('fromCity');
                    }}
                    placeholder="Street, park, town, city or state"
                    className={`${inputClass} ${isFieldUncertain('fromCity') ? 'border-amber-500 ring-2 ring-amber-400/30 bg-amber-50/40' : ''}`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                    Destination Location <span className="text-[11px] font-normal text-[#5C6F91]">(Optional)</span>
                    {isFieldUncertain('toCity') && (
                      <span className="ml-1.5 text-[10px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">
                        Verify scanned text
                      </span>
                    )}
                  </label>
                  <input
                    type="text"
                    value={toCity}
                    onChange={(e) => {
                      setToCity(e.target.value);
                      clearFieldUncertainty('toCity');
                    }}
                    placeholder="Street, avenue, estate, city or state"
                    className={`${inputClass} ${isFieldUncertain('toCity') ? 'border-amber-500 ring-2 ring-amber-400/30 bg-amber-50/40' : ''}`}
                  />
                </div>
              </div>

              {/* Sender & Receiver Details */}
              <div className="pt-5 border-t border-[#DCE6FA] grid grid-cols-1 sm:grid-cols-2 gap-5">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold text-[#101C36] uppercase tracking-wider">
                      Sender Information
                    </h3>
                    <span className="text-[11px] text-[#5C6F91]">Optional</span>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#2D3B55] mb-1">
                      Sender Name
                      {isFieldUncertain('senderName') && (
                        <span className="ml-1.5 text-[10px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">
                          Verify scanned text
                        </span>
                      )}
                    </label>
                    <input
                      type="text"
                      value={senderName}
                      onChange={(e) => {
                        setSenderName(e.target.value);
                        clearFieldUncertainty('senderName');
                      }}
                      placeholder="Sender full name or business"
                      className={`${inputClass} ${isFieldUncertain('senderName') ? 'border-amber-500 ring-2 ring-amber-400/30 bg-amber-50/40' : ''}`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#2D3B55] mb-1">
                      Sender Phone Number
                      {isFieldUncertain('senderPhone') && (
                        <span className="ml-1.5 text-[10px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">
                          Verify scanned text
                        </span>
                      )}
                    </label>
                    <input
                      type="tel"
                      value={senderPhone}
                      onChange={(e) => {
                        setSenderPhone(e.target.value);
                        clearFieldUncertainty('senderPhone');
                      }}
                      placeholder="Sender phone number"
                      className={`${inputClass} ${isFieldUncertain('senderPhone') ? 'border-amber-500 ring-2 ring-amber-400/30 bg-amber-50/40' : ''}`}
                    />
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold text-[#101C36] uppercase tracking-wider">
                      Receiver Information
                    </h3>
                    <span className="text-[11px] text-[#5C6F91]">Optional</span>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#2D3B55] mb-1">
                      Receiver Name
                      {isFieldUncertain('receiverName') && (
                        <span className="ml-1.5 text-[10px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">
                          Verify scanned text
                        </span>
                      )}
                    </label>
                    <input
                      type="text"
                      value={receiverName}
                      onChange={(e) => {
                        setReceiverName(e.target.value);
                        clearFieldUncertainty('receiverName');
                      }}
                      placeholder="Receiver full name"
                      className={`${inputClass} ${isFieldUncertain('receiverName') ? 'border-amber-500 ring-2 ring-amber-400/30 bg-amber-50/40' : ''}`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#2D3B55] mb-1">
                      Receiver Phone Number
                      {isFieldUncertain('receiverPhone') && (
                        <span className="ml-1.5 text-[10px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">
                          Verify scanned text
                        </span>
                      )}
                    </label>
                    <input
                      type="tel"
                      value={receiverPhone}
                      onChange={(e) => {
                        setReceiverPhone(e.target.value);
                        clearFieldUncertainty('receiverPhone');
                      }}
                      placeholder="Receiver phone number"
                      className={`${inputClass} ${isFieldUncertain('receiverPhone') ? 'border-amber-500 ring-2 ring-amber-400/30 bg-amber-50/40' : ''}`}
                    />
                  </div>
                </div>
              </div>

              {/* Carrier Driver & Vehicle (Optional) */}
              <div className="pt-5 border-t border-[#DCE6FA] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h3 className="text-xs font-bold text-[#101C36] uppercase tracking-wider">
                      Carrier Driver &amp; Vehicle
                    </h3>
                    <span className="text-[11px] text-[#5C6F91]">Optional</span>
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    {drivers.length > 0 && (
                      <select
                        onChange={handleSelectExistingDriver}
                        defaultValue=""
                        className="text-xs bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl px-2.5 py-1.5 text-[#101C36]"
                      >
                        <option value="">Reuse Driver ({drivers.length})</option>
                        {drivers.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.fullName}
                          </option>
                        ))}
                      </select>
                    )}
                    {vehicles.length > 0 && (
                      <select
                        onChange={handleSelectExistingVehicle}
                        defaultValue=""
                        className="text-xs bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl px-2.5 py-1.5 text-[#101C36]"
                      >
                        <option value="">Reuse Vehicle</option>
                        {vehicles.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.vehicleNumber}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>

                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-[#2D3B55] mb-1">
                      Driver&apos;s Motor Number
                      {isFieldUncertain('vehicleNumber') && (
                        <span className="ml-1.5 text-[10px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">
                          Verify scanned text
                        </span>
                      )}
                    </label>
                    <div className="flex items-stretch gap-2">
                      <input
                        type="text"
                        value={vehicleNumber}
                        onChange={(e) => {
                          handleMotorNumberChange(e.target.value);
                          clearFieldUncertainty('vehicleNumber');
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleConfirmMotorNumber();
                          }
                        }}
                        placeholder="Motor / plate number (optional)"
                        className={`${inputClass} uppercase font-mono font-semibold flex-1 ${isFieldUncertain('vehicleNumber') ? 'border-amber-500 ring-2 ring-amber-400/30 bg-amber-50/40' : ''}`}
                      />
                      <button
                        type="button"
                        onClick={handleConfirmMotorNumber}
                        disabled={driverLookupStatus === 'checking' || !vehicleNumber.trim()}
                        className="px-4 min-h-[42px] bg-[#2457D6] hover:bg-[#1D46B8] text-white font-semibold text-xs rounded-xl inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50 cursor-pointer transition-colors shadow-2xs"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>{driverLookupStatus === 'checking' ? 'Checking...' : 'Confirm'}</span>
                      </button>
                    </div>
                  </div>

                  {driverLookupError && (
                    <div className="px-3.5 py-2.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 flex items-center gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                      <span>{driverLookupError}</span>
                    </div>
                  )}

                  {driverLookupStatus === 'matched' && matchedDriver && (
                    <div className="px-3.5 py-2.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900 flex items-start gap-2">
                      <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-bold">Driver recognized from Driver &amp; Fleet records</p>
                        <p className="text-emerald-800 mt-0.5">
                          Auto-populated <span className="font-semibold">{matchedDriver.fullName}</span>
                          {matchedDriver.phoneNumber ? ` (${matchedDriver.phoneNumber})` : ''}.
                        </p>
                      </div>
                    </div>
                  )}

                  {driverLookupStatus === 'unregistered' && (
                    <div className="px-3.5 py-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 space-y-2">
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                        <div>
                          <p className="font-bold">Unregistered motor number</p>
                          <p className="text-amber-800 mt-0.5">
                            No registered driver matched <span className="font-mono font-bold">{vehicleNumber.trim().toUpperCase()}</span>. Enter the driver&apos;s name and phone number manually below if available.
                          </p>
                        </div>
                      </div>
                      <label className="flex items-center gap-2 pt-1 cursor-pointer select-none text-amber-950 font-semibold">
                        <input
                          type="checkbox"
                          checked={saveDriverToFleet}
                          onChange={(e) => setSaveDriverToFleet(e.target.checked)}
                          className="w-4 h-4 rounded border-amber-400 text-[#2457D6] focus:ring-[#2457D6]"
                        />
                        <span>Save this driver in Driver &amp; Fleet for future use</span>
                      </label>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[#2D3B55] mb-1">
                        Driver Name
                        {isFieldUncertain('driverName') && (
                          <span className="ml-1.5 text-[10px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">
                            Verify scanned text
                          </span>
                        )}
                      </label>
                      <input
                        type="text"
                        value={driverName}
                        onChange={(e) => {
                          setDriverName(e.target.value);
                          clearFieldUncertainty('driverName');
                        }}
                        placeholder="Driver full name (optional)"
                        className={`${inputClass} ${isFieldUncertain('driverName') ? 'border-amber-500 ring-2 ring-amber-400/30 bg-amber-50/40' : ''}`}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#2D3B55] mb-1">
                        Driver Phone Number
                        {isFieldUncertain('driverPhone') && (
                          <span className="ml-1.5 text-[10px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">
                            Verify scanned text
                          </span>
                        )}
                      </label>
                      <input
                        type="tel"
                        value={driverPhone}
                        onChange={(e) => {
                          setDriverPhone(e.target.value);
                          clearFieldUncertainty('driverPhone');
                        }}
                        placeholder="Driver phone number (optional)"
                        className={`${inputClass} ${isFieldUncertain('driverPhone') ? 'border-amber-500 ring-2 ring-amber-400/30 bg-amber-50/40' : ''}`}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Parcel Quantity & Contents */}
              <div className="pt-5 border-t border-[#DCE6FA] grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                    Number of Parcels *
                    {isFieldUncertain('parcelCount') && (
                      <span className="ml-1 text-[10px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">
                        Verify
                      </span>
                    )}
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setParcelCount((p) => Math.max(1, p - 1))}
                      className="w-10 h-[42px] bg-[#EEF4FF] hover:bg-[#DCE6FA] border border-[#C5D6F5] text-[#101C36] rounded-xl font-bold text-base cursor-pointer shrink-0 transition-colors"
                    >
                      -
                    </button>
                    <input
                      type="number"
                      min={1}
                      required
                      value={parcelCount}
                      onChange={(e) => {
                        setParcelCount(Math.max(1, parseInt(e.target.value, 10) || 1));
                        clearFieldUncertainty('parcelCount');
                      }}
                      className={`${inputClass} text-center font-bold text-base tabular-nums`}
                    />
                    <button
                      type="button"
                      onClick={() => setParcelCount((p) => p + 1)}
                      className="w-10 h-[42px] bg-[#EEF4FF] hover:bg-[#DCE6FA] border border-[#C5D6F5] text-[#101C36] rounded-xl font-bold text-base cursor-pointer shrink-0 transition-colors"
                    >
                      +
                    </button>
                  </div>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                    Parcel Description / Contents
                    {isFieldUncertain('description') && (
                      <span className="ml-1.5 text-[10px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">
                        Verify scanned text
                      </span>
                    )}
                  </label>
                  <input
                    type="text"
                    value={description}
                    onChange={(e) => {
                      setDescription(e.target.value);
                      clearFieldUncertainty('description');
                    }}
                    placeholder="Enter description only as written/inspected"
                    className={`${inputClass} ${isFieldUncertain('description') ? 'border-amber-500 ring-2 ring-amber-400/30 bg-amber-50/40' : ''}`}
                  />
                </div>
              </div>

              {/* Optional Payment Details Section */}
              <div className="pt-5 border-t border-[#DCE6FA] space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-[#101C36] uppercase tracking-wider flex items-center gap-1.5">
                    <CreditCard className="w-3.5 h-3.5 text-[#2457D6]" />
                    <span>Payment Details</span>
                  </h3>
                  <span className="text-[11px] text-[#5C6F91]">Optional</span>
                </div>
                <p className="text-xs text-[#5C6F91]">
                  Both payment fields operate independently and only appear on the printed receipt if selected.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 pt-1">
                  {/* A. Waybill Price */}
                  <div className="space-y-2.5 p-3.5 rounded-2xl bg-[#EEF4FF]/60 border border-[#DCE6FA]">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-semibold text-[#101C36] flex items-center flex-wrap gap-1.5">
                        <span>A. Waybill Price</span>
                        {isFieldUncertain('waybillPaymentStatus') && (
                          <span className="text-[10px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">
                            Verify
                          </span>
                        )}
                      </label>
                      {(waybillPaymentStatus || waybillPrice.trim()) && (
                        <button
                          type="button"
                          onClick={() => {
                            setWaybillPaymentStatus('');
                            setWaybillPrice('');
                            clearFieldUncertainty('waybillPaymentStatus');
                            clearFieldUncertainty('waybillPrice');
                          }}
                          className="text-[11px] text-[#5C6F91] hover:text-rose-700 underline font-medium cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>

                    <div
                      className={`grid grid-cols-2 gap-1.5 p-1 bg-white rounded-xl border ${
                        isFieldUncertain('waybillPaymentStatus')
                          ? 'border-amber-500 ring-2 ring-amber-400/30 bg-amber-50/40'
                          : 'border-[#C5D6F5]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          clearFieldUncertainty('waybillPaymentStatus');
                          clearFieldUncertainty('waybillPrice');
                          if (waybillPaymentStatus === 'paid') {
                            setWaybillPaymentStatus('');
                          } else {
                            setWaybillPaymentStatus('paid');
                            setWaybillPrice('');
                          }
                        }}
                        className={`h-8 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                          waybillPaymentStatus === 'paid'
                            ? 'bg-emerald-600 text-white shadow-2xs'
                            : 'text-[#101C36] hover:bg-[#EEF4FF]'
                        }`}
                      >
                        PAID
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          clearFieldUncertainty('waybillPaymentStatus');
                          if (waybillPaymentStatus === 'not_paid') {
                            setWaybillPaymentStatus('');
                            setWaybillPrice('');
                          } else {
                            setWaybillPaymentStatus('not_paid');
                          }
                        }}
                        className={`h-8 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                          waybillPaymentStatus === 'not_paid'
                            ? 'bg-amber-600 text-white shadow-2xs'
                            : 'text-[#101C36] hover:bg-[#EEF4FF]'
                        }`}
                      >
                        NOT PAID
                      </button>
                    </div>

                    {(waybillPaymentStatus === 'not_paid' || (!waybillPaymentStatus && waybillPrice.trim().length > 0)) && (
                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-[#2D3B55]">
                          {waybillPaymentStatus === 'not_paid'
                            ? 'Enter Waybill Amount Due (₦) *'
                            : 'Waybill Amount (₦) — select PAID or NOT PAID to save'}
                          {isFieldUncertain('waybillPrice') && (
                            <span className="ml-1.5 text-[10px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">
                              Verify
                            </span>
                          )}
                        </label>
                        <div className="relative">
                          <span className="absolute left-3 top-2.5 text-[#5C6F91] text-sm font-bold">₦</span>
                          <input
                            type="number"
                            min={0}
                            step="any"
                            required={waybillPaymentStatus === 'not_paid'}
                            value={waybillPrice}
                            onChange={(e) => {
                              setWaybillPrice(e.target.value);
                              clearFieldUncertainty('waybillPrice');
                            }}
                            placeholder="e.g. 5000"
                            className={`${inputClass} bg-white pl-8 font-bold tabular-nums ${
                              isFieldUncertain('waybillPrice') ? 'border-amber-500 ring-2 ring-amber-400/30 bg-amber-50/40' : ''
                            }`}
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* B. Storekeeping Price */}
                  <div className="space-y-2.5 p-3.5 rounded-2xl bg-[#EEF4FF]/60 border border-[#DCE6FA]">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-semibold text-[#101C36] flex items-center flex-wrap gap-1.5">
                        <span>B. Storekeeping Price</span>
                        {isFieldUncertain('storekeepingPaymentStatus') && (
                          <span className="text-[10px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">
                            Verify
                          </span>
                        )}
                      </label>
                      {(storekeepingPaymentStatus || storekeepingPrice.trim()) && (
                        <button
                          type="button"
                          onClick={() => {
                            setStorekeepingPaymentStatus('');
                            setStorekeepingPrice('');
                            clearFieldUncertainty('storekeepingPaymentStatus');
                            clearFieldUncertainty('storekeepingPrice');
                          }}
                          className="text-[11px] text-[#5C6F91] hover:text-rose-700 underline font-medium cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>

                    <div
                      className={`grid grid-cols-2 gap-1.5 p-1 bg-white rounded-xl border ${
                        isFieldUncertain('storekeepingPaymentStatus')
                          ? 'border-amber-500 ring-2 ring-amber-400/30 bg-amber-50/40'
                          : 'border-[#C5D6F5]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          clearFieldUncertainty('storekeepingPaymentStatus');
                          clearFieldUncertainty('storekeepingPrice');
                          if (storekeepingPaymentStatus === 'paid') {
                            setStorekeepingPaymentStatus('');
                          } else {
                            setStorekeepingPaymentStatus('paid');
                            setStorekeepingPrice('');
                          }
                        }}
                        className={`h-8 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                          storekeepingPaymentStatus === 'paid'
                            ? 'bg-emerald-600 text-white shadow-2xs'
                            : 'text-[#101C36] hover:bg-[#EEF4FF]'
                        }`}
                      >
                        PAID
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          clearFieldUncertainty('storekeepingPaymentStatus');
                          if (storekeepingPaymentStatus === 'not_paid') {
                            setStorekeepingPaymentStatus('');
                            setStorekeepingPrice('');
                          } else {
                            setStorekeepingPaymentStatus('not_paid');
                          }
                        }}
                        className={`h-8 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                          storekeepingPaymentStatus === 'not_paid'
                            ? 'bg-amber-600 text-white shadow-2xs'
                            : 'text-[#101C36] hover:bg-[#EEF4FF]'
                        }`}
                      >
                        NOT PAID
                      </button>
                    </div>

                    {(storekeepingPaymentStatus === 'not_paid' || (!storekeepingPaymentStatus && storekeepingPrice.trim().length > 0)) && (
                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-[#2D3B55]">
                          {storekeepingPaymentStatus === 'not_paid'
                            ? 'Enter Storekeeping Amount Due (₦) *'
                            : 'Storekeeping Amount (₦) — select PAID or NOT PAID to save'}
                          {isFieldUncertain('storekeepingPrice') && (
                            <span className="ml-1.5 text-[10px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">
                              Verify
                            </span>
                          )}
                        </label>
                        <div className="relative">
                          <span className="absolute left-3 top-2.5 text-[#5C6F91] text-sm font-bold">₦</span>
                          <input
                            type="number"
                            min={0}
                            step="any"
                            required={storekeepingPaymentStatus === 'not_paid'}
                            value={storekeepingPrice}
                            onChange={(e) => {
                              setStorekeepingPrice(e.target.value);
                              clearFieldUncertainty('storekeepingPrice');
                            }}
                            placeholder="e.g. 2000"
                            className={`${inputClass} bg-white pl-8 font-bold tabular-nums ${
                              isFieldUncertain('storekeepingPrice') ? 'border-amber-500 ring-2 ring-amber-400/30 bg-amber-50/40' : ''
                            }`}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Gallery & Camera Photographs */}
              <div className="pt-5 border-t border-[#DCE6FA] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-bold text-[#101C36] uppercase tracking-wider flex items-center gap-1.5">
                    <ImageIcon className="w-3.5 h-3.5 text-[#2457D6]" />
                    <span>Parcel Photographs</span>
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={photoProcessing}
                      onClick={() => triggerFilePicker(parcelCameraInputRef)}
                      className="cursor-pointer bg-[#EEF4FF] border border-[#C5D6F5] text-[#101C36] hover:bg-[#DCE6FA] px-3 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
                    >
                      <Camera className="w-3.5 h-3.5 text-[#2457D6]" />
                      <span>Take Photo</span>
                    </button>
                    <button
                      type="button"
                      disabled={photoProcessing}
                      onClick={() => triggerFilePicker(parcelGalleryInputRef)}
                      className="cursor-pointer bg-[#EEF4FF] border border-[#C5D6F5] text-[#101C36] hover:bg-[#DCE6FA] px-3 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
                    >
                      <Upload className="w-3.5 h-3.5 text-[#2457D6]" />
                      <span>Choose Photos</span>
                    </button>
                  </div>
                  <input
                    ref={parcelCameraInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={(e) => handlePhotoUpload(e, false)}
                    className="hidden"
                  />
                  <input
                    ref={parcelGalleryInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={(e) => handlePhotoUpload(e, false)}
                    className="hidden"
                  />
                </div>

                {photoProcessing && (
                  <p className="text-xs text-[#2457D6] font-medium flex items-center gap-1.5">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Optimizing and attaching photograph...</span>
                  </p>
                )}

                {photos.length > 0 && (
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5 pt-1">
                    {photos.map((photo, idx) => (
                      <div key={`parcel-photo-${idx}-${photo.slice(0, 32)}`} className="relative group rounded-xl overflow-hidden border border-[#C5D6F5] aspect-square bg-[#EEF4FF]">
                        <img src={photo} alt={`Parcel ${idx + 1}`} className="w-full h-full object-cover" />
                        <button
                          type="button"
                          onClick={() => removePhoto(idx, false)}
                          className="absolute top-1.5 right-1.5 bg-rose-600 hover:bg-rose-700 text-white p-1 rounded-lg transition-colors cursor-pointer"
                          aria-label="Remove photo"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Damage Reporting Toggle */}
              <div className="pt-5 border-t border-[#DCE6FA]">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-[#FF922E]" />
                    <span className="text-sm font-semibold text-[#101C36]">
                      Report Damaged Parcel on Intake
                    </span>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isDamaged}
                      onChange={(e) => setIsDamaged(e.target.checked)}
                      className="sr-only peer"
                    />
                    <div className="w-11 h-6 bg-[#DCE6FA] rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-[#C5D6F5] after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[#FF922E]"></div>
                  </label>
                </div>

                {isDamaged && (
                  <div className="mt-4 space-y-3 pt-3 border-t border-[#DCE6FA]">
                    <div>
                      <label className="block text-xs font-medium text-[#2D3B55] mb-1">
                        Damage Description *
                      </label>
                      <textarea
                        rows={2}
                        value={damageNotes}
                        onChange={(e) => setDamageNotes(e.target.value)}
                        placeholder="Describe damage (e.g., torn carton, cracked seal, dented casing)"
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={photoProcessing}
                          onClick={() => triggerFilePicker(damageCameraInputRef)}
                          className="cursor-pointer inline-flex items-center gap-1.5 text-xs text-amber-900 font-semibold bg-amber-50 border border-amber-200 hover:bg-amber-100 px-3 py-1.5 rounded-xl transition-colors disabled:opacity-50"
                        >
                          <Camera className="w-3.5 h-3.5" />
                          <span>Capture Damage Photo</span>
                        </button>
                        <button
                          type="button"
                          disabled={photoProcessing}
                          onClick={() => triggerFilePicker(damageGalleryInputRef)}
                          className="cursor-pointer inline-flex items-center gap-1.5 text-xs text-amber-900 font-semibold bg-amber-50 border border-amber-200 hover:bg-amber-100 px-3 py-1.5 rounded-xl transition-colors disabled:opacity-50"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>Add Damage Evidence Photos</span>
                        </button>
                      </div>
                      <input
                        ref={damageCameraInputRef}
                        type="file"
                        accept="image/*"
                        capture="environment"
                        onChange={(e) => handlePhotoUpload(e, true)}
                        className="hidden"
                      />
                      <input
                        ref={damageGalleryInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={(e) => handlePhotoUpload(e, true)}
                        className="hidden"
                      />
                      {damagePhotos.length > 0 && (
                        <div className="grid grid-cols-4 gap-2 mt-2">
                          {damagePhotos.map((p, idx) => (
                            <div key={`damage-photo-${idx}-${p.slice(0, 32)}`} className="relative rounded-xl overflow-hidden border border-amber-300 aspect-square">
                              <img src={p} alt="Damage" className="w-full h-full object-cover" />
                              <button
                                type="button"
                                onClick={() => removePhoto(idx, true)}
                                className="absolute top-1 right-1 bg-rose-600 text-white p-1 rounded cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              <div className="flex items-center justify-end gap-2.5 pt-5 border-t border-[#DCE6FA]">
                <button
                  type="button"
                  onClick={handleIntentionalClose}
                  className="px-4 h-[42px] rounded-xl bg-[#EEF4FF] hover:bg-[#DCE6FA] border border-[#C5D6F5] text-[#101C36] font-semibold text-sm transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={loading || photoProcessing || isScanningWaybill}
                  className="px-5 h-[42px] rounded-xl bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#1D46B8] hover:to-[#101C36] text-white font-semibold text-sm transition-all disabled:opacity-50 cursor-pointer shadow-xs"
                >
                  {loading ? 'Registering...' : 'Register Consignment'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
      </div>
    </ModalPortal>
  );
};
