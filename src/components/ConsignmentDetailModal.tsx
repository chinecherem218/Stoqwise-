import React, { useState, useEffect } from 'react';
import { Consignment, Company } from '../types';
import { useAuth } from '../context/AuthContext';
import { useSync } from '../context/SyncContext';
import { generateConsignmentPDF } from '../utils/exportUtils';
import {
  X,
  Printer,
  CheckCircle2,
  AlertTriangle,
  Phone,
  Edit3,
  Eye,
  Trash2,
  FileText,
  Download,
  MessageCircle,
} from 'lucide-react';
import { ModalPortal } from './ModalPortal';
import { WhatsAppMessageModal } from './WhatsAppMessageModal';
import { hasReceiverPhoneNumber } from '../utils/whatsappUtils';

interface ConsignmentDetailModalProps {
  consignment: Consignment | null;
  isOpen: boolean;
  onClose: () => void;
  onOpenCollection: (consignment: Consignment) => void;
  onOpenDamage: (consignment: Consignment) => void;
  onOpenWhatsApp?: (consignment: Consignment) => void;
  onConsignmentUpdated?: (consignment: Consignment) => void;
  onNavigateToSettings?: (tab: 'company' | 'branches') => void;
}

export const ConsignmentDetailModal: React.FC<ConsignmentDetailModalProps> = ({
  consignment,
  isOpen,
  onClose,
  onOpenCollection,
  onOpenDamage,
  onOpenWhatsApp,
  onConsignmentUpdated,
  onNavigateToSettings,
}) => {
  const { user, company } = useAuth();
  const { updateConsignment, deleteConsignment, branches, refreshData } = useSync();

  const [owningCompany, setOwningCompany] = useState<Company | null>(company);
  const [showReceiptModal, setShowReceiptModal] = useState(false);
  const [showLocalWhatsAppModal, setShowLocalWhatsAppModal] = useState(false);
  const [showArrivalConfirm, setShowArrivalConfirm] = useState(false);
  const [arrivalBranchId, setArrivalBranchId] = useState('');
  const [arrivalStorageLocation, setArrivalStorageLocation] = useState('');
  const [arrivalIsDamaged, setArrivalIsDamaged] = useState(false);
  const [arrivalDamageNotes, setArrivalDamageNotes] = useState('');
  const [arrivalSaving, setArrivalSaving] = useState(false);
  const [arrivalError, setArrivalError] = useState<string | null>(null);
  const [arrivalSuccessNote, setArrivalSuccessNote] = useState<string | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [receiverName, setReceiverName] = useState('');
  const [receiverPhone, setReceiverPhone] = useState('');
  const [storageLocation, setStorageLocation] = useState('');
  const [parcelCount, setParcelCount] = useState<number>(1);
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [activePhoto, setActivePhoto] = useState<string | null>(null);

  // Payment edit states
  const [waybillPaymentStatus, setWaybillPaymentStatus] = useState<'paid' | 'not_paid' | ''>('');
  const [waybillPrice, setWaybillPrice] = useState<string>('');
  const [storekeepingPaymentStatus, setStorekeepingPaymentStatus] = useState<'paid' | 'not_paid' | ''>('');
  const [storekeepingPrice, setStorekeepingPrice] = useState<string>('');

  // Automatically ensure receipt and details always use the owning business info
  useEffect(() => {
    if (!consignment) return;
    if (company && company.id === consignment.companyId) {
      setOwningCompany(company);
      return;
    }
    if (!user) return;
    fetch(`/api/companies/${consignment.companyId}`, {
      headers: {
        'x-user-id': user.id,
        'x-company-id': user.companyId,
      },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.company) {
          setOwningCompany(data.company);
        } else if (company) {
          setOwningCompany(company);
        }
      })
      .catch(() => {
        if (company) setOwningCompany(company);
      });
  }, [consignment, company, user]);

  useEffect(() => {
    setShowArrivalConfirm(false);
    setArrivalError(null);
    setArrivalSuccessNote(null);
  }, [consignment?.id]);

  if (!isOpen || !consignment) return null;

  const branch = branches.find((b) => b.id === consignment.branchId);
  const activeCompany = owningCompany || company || {
    id: consignment.companyId,
    name: 'STOQWISE Transport Terminal',
    contactPhone: '',
    address: 'Central Station Terminal',
    state: 'Nigeria',
    createdAt: '',
    contactEmail: '',
  };

  const startEdit = () => {
    setEditError(null);
    setReceiverName(consignment.receiverName || '');
    setReceiverPhone(consignment.receiverPhone || '');
    setStorageLocation(consignment.storageLocation);
    setParcelCount(consignment.parcelCount);
    setVehicleNumber(consignment.vehicleNumber || '');
    setWaybillPaymentStatus(consignment.waybillPaymentStatus || '');
    setWaybillPrice(consignment.waybillPrice !== undefined && consignment.waybillPrice !== null ? String(consignment.waybillPrice) : '');
    setStorekeepingPaymentStatus(consignment.storekeepingPaymentStatus || '');
    setStorekeepingPrice(consignment.storekeepingPrice !== undefined && consignment.storekeepingPrice !== null ? String(consignment.storekeepingPrice) : '');
    setIsEditing(true);
  };

  const saveEdit = async () => {
    setEditError(null);
    setIsSavingEdit(true);
    try {
      const res = await updateConsignment(consignment.id, {
        receiverName: receiverName.trim() || null,
        receiverPhone: receiverPhone.trim() || null,
        storageLocation: storageLocation.trim(),
        parcelCount: Math.max(consignment.collectedCount, Math.floor(parcelCount)),
        vehicleNumber: vehicleNumber.trim().toUpperCase(),
        waybillPaymentStatus: waybillPaymentStatus || null,
        waybillPrice: waybillPaymentStatus === 'not_paid' && waybillPrice.trim() ? Number(waybillPrice) : null,
        storekeepingPaymentStatus: storekeepingPaymentStatus || null,
        storekeepingPrice: storekeepingPaymentStatus === 'not_paid' && storekeepingPrice.trim() ? Number(storekeepingPrice) : null,
      });

      if (!res || !res.success) {
        setEditError(res?.error || 'Failed to save consignment corrections.');
        return;
      }

      setIsEditing(false);
    } catch (err: any) {
      setEditError(err?.message || 'Error saving consignment corrections.');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handlePrintPDF = () => {
    if (consignment) {
      generateConsignmentPDF(consignment, activeCompany);
    }
  };

  const openConfirmArrival = () => {
    setArrivalError(null);
    setArrivalSuccessNote(null);
    setArrivalBranchId(
      consignment.destinationBranchId || user?.branchId || branches[0]?.id || ''
    );
    setArrivalStorageLocation('');
    setArrivalIsDamaged(false);
    setArrivalDamageNotes('');
    setShowArrivalConfirm(true);
  };

  const handleConfirmArrivalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !consignment) return;
    if (!arrivalStorageLocation.trim()) {
      setArrivalError('Enter the storage shelf or bay location where this parcel is placed.');
      return;
    }
    setArrivalError(null);
    setArrivalSaving(true);
    try {
      const res = await fetch(`/api/consignments/${consignment.id}/confirm-arrival`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': user.id,
          'x-company-id': user.companyId,
        },
        body: JSON.stringify({
          destinationBranchId: arrivalBranchId || consignment.destinationBranchId || user.branchId || '',
          storageLocation: arrivalStorageLocation.trim(),
          isDamaged: arrivalIsDamaged,
          damageNotes: arrivalDamageNotes.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.consignment) {
        setArrivalError(data.error || 'Failed to confirm parcel arrival.');
        return;
      }
      setShowArrivalConfirm(false);
      setArrivalSuccessNote(
        'Branch arrival confirmed and saved. Automatic arrival SMS job has been processed.'
      );
      onConsignmentUpdated?.(data.consignment);
      await refreshData();
    } catch {
      setArrivalError('Network error while confirming arrival. Please try again.');
    } finally {
      setArrivalSaving(false);
    }
  };

  const pctCollected = consignment.parcelCount > 0
    ? Math.round((consignment.collectedCount / consignment.parcelCount) * 100)
    : 0;

  const statusConfig =
    consignment.status === 'collected'
      ? { dot: 'bg-emerald-600', text: 'text-emerald-700', label: 'Collected' }
      : consignment.status === 'partially_collected'
      ? { dot: 'bg-amber-600', text: 'text-amber-700', label: 'Partially Collected' }
      : consignment.status === 'damaged'
      ? { dot: 'bg-rose-600', text: 'text-rose-700', label: 'Damaged' }
      : consignment.status === 'dispatched' || consignment.status === 'in_storage'
      ? { dot: 'bg-[#2457D6]', text: 'text-[#2457D6]', label: 'In Storage' }
      : { dot: 'bg-slate-600', text: 'text-slate-700', label: consignment.status.replace('_', ' ') };

  return (
    <ModalPortal onClose={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        className="fixed inset-0 z-[100] overflow-hidden bg-[#0B152A]/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      >
        <div className="bg-white rounded-3xl shadow-2xl max-w-3xl w-full overflow-hidden border border-[#C5D6F5] max-h-[90vh] flex flex-col animate-stoq-modal">
        {/* Deep Navy Architectural Modal Header */}
        <div className="bg-stoq-navy-mesh text-white border-b border-white/10 px-5 sm:px-6 py-4.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3.5">
            <span className="font-mono text-lg sm:text-xl font-bold text-[#FF922E] bg-white/10 border border-white/15 px-3.5 py-1.5 rounded-xl tracking-wider tabular-nums">
              {consignment.code}
            </span>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-white leading-tight">
                {consignment.code.startsWith('TEMP-') ? 'Temporary Offline Reference' : 'Consignment Dossier'}
              </h2>
              <p className="text-xs text-[#C5D6F5] mt-0.5 tabular-nums">
                {consignment.code.startsWith('TEMP-')
                  ? 'Pending sync — permanent code assigns automatically when online'
                  : `Received ${new Date(consignment.receivedAt).toLocaleString()}`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowReceiptModal(true)}
              className="inline-flex items-center gap-1.5 bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#1D46B8] hover:to-[#0B152A] text-white px-3.5 py-2 rounded-xl text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
              title="View and print official paper receipt"
            >
              <FileText className="w-4 h-4" />
              <span className="hidden sm:inline">View &amp; Print Receipt</span>
            </button>
            <button
              onClick={handlePrintPDF}
              className="inline-flex items-center gap-1.5 bg-white/10 hover:bg-white/20 text-white border border-white/20 px-3 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title="Download official PDF waybill"
            >
              <Download className="w-4 h-4 text-[#C5D6F5]" />
              <span className="hidden sm:inline">Export PDF</span>
            </button>
            <button
              onClick={onClose}
              className="text-[#C5D6F5] hover:text-white p-2 rounded-xl hover:bg-white/10 transition-colors cursor-pointer"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="p-5 sm:p-6 overflow-y-auto flex-1 space-y-6">
          {/* Unified Inventory Status & Action Strip (zero nested boxes) */}
          <div className="border border-[#C5D6F5] rounded-2xl bg-white overflow-hidden">
            <div className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3 flex-wrap">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold capitalize">
                  <span className={`w-2 h-2 rounded-full ${statusConfig.dot}`} />
                  <span className={statusConfig.text}>{statusConfig.label}</span>
                </span>
                {consignment.isDamaged && consignment.status !== 'damaged' && (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-rose-700">
                    <span className="text-[#C5D6F5]">/</span>
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>Damage Flagged</span>
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                {consignment.status === 'dispatched' &&
                  (user?.permissions.canRegister ||
                    user?.permissions.canEdit ||
                    user?.permissions.canCollect) && (
                    <button
                      type="button"
                      onClick={openConfirmArrival}
                      className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 bg-[#FF922E] hover:bg-[#ea7c17] text-[#101C36] px-3.5 py-2 rounded-xl text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Confirm Arrival &amp; Store</span>
                    </button>
                  )}

                {consignment.remainingCount > 0 && user?.permissions.canCollect && (
                  <button
                    onClick={() => onOpenCollection(consignment)}
                    className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#1D46B8] hover:to-[#101C36] text-white px-3.5 py-2 rounded-xl text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Record Collection</span>
                  </button>
                )}

                {hasReceiverPhoneNumber(consignment.receiverPhone) && (
                  <button
                    type="button"
                    onClick={() => {
                      if (onOpenWhatsApp) {
                        onOpenWhatsApp(consignment);
                      } else {
                        setShowLocalWhatsAppModal(true);
                      }
                    }}
                    className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
                    title="Send individual parcel arrival message to receiver via WhatsApp"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>WhatsApp Notice</span>
                  </button>
                )}

                <button
                  onClick={() => onOpenDamage(consignment)}
                  className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 px-3 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>Report Damage</span>
                </button>

                {user?.permissions.canEdit && !isEditing && (
                  <button
                    onClick={startEdit}
                    className="p-2 text-[#5C6F91] hover:text-[#101C36] rounded-xl hover:bg-[#EEF4FF] border border-[#C5D6F5] transition-colors cursor-pointer"
                    title="Edit Consignment"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                )}

                {(user?.permissions.canEdit || user?.role === 'admin' || user?.role === 'manager') && (
                  <button
                    onClick={() => {
                      setDeleteError(null);
                      setShowDeleteConfirm(true);
                    }}
                    className="p-2 text-rose-600 hover:text-rose-700 rounded-xl hover:bg-rose-50 border border-rose-200 transition-colors cursor-pointer"
                    title="Delete Consignment"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {/* Unified Soft-Blue Hairline KPI Strip */}
            <div className="grid grid-cols-3 divide-x divide-[#DCE6FA] border-t border-[#DCE6FA] bg-[#EEF4FF]/70">
              <div className="px-4 py-3 text-center">
                <span className="text-[11px] font-semibold text-[#5C6F91] block">Received</span>
                <p className="text-xl font-bold text-[#101C36] tabular-nums mt-0.5">{consignment.parcelCount}</p>
              </div>
              <div className="px-4 py-3 text-center">
                <span className="text-[11px] font-semibold text-emerald-700 block">Collected</span>
                <p className="text-xl font-bold text-emerald-700 tabular-nums mt-0.5">{consignment.collectedCount}</p>
              </div>
              <div className="px-4 py-3 text-center">
                <span className="text-[11px] font-semibold text-[#2457D6] block">Remaining</span>
                <p className="text-xl font-bold text-[#2457D6] tabular-nums mt-0.5">{consignment.remainingCount}</p>
              </div>
            </div>

            {/* Progress Bar */}
            <div className="px-4 py-2.5 border-t border-[#DCE6FA] bg-white">
              <div className="flex justify-between text-xs text-[#5C6F91] mb-1.5 tabular-nums">
                <span>Collection Progress</span>
                <span className="font-semibold text-[#101C36]">{pctCollected}% collected</span>
              </div>
              <div className="w-full bg-[#DCE6FA] rounded-full h-1.5 overflow-hidden">
                <div
                  className="bg-gradient-to-r from-[#2457D6] to-[#FF922E] h-1.5 rounded-full transition-all duration-300"
                  style={{ width: `${pctCollected}%` }}
                />
              </div>
            </div>
          </div>

          {arrivalSuccessNote && (
            <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-semibold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{arrivalSuccessNote}</span>
            </div>
          )}

          {showArrivalConfirm && (
            <form
              onSubmit={handleConfirmArrivalSubmit}
              className="p-4 sm:p-5 rounded-2xl border border-[#FDBA74] bg-[#FFF7ED]/70 space-y-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-bold text-[#101C36]">
                  Confirm Destination Branch Arrival
                </h4>
                <button
                  type="button"
                  onClick={() => setShowArrivalConfirm(false)}
                  className="text-xs font-semibold text-slate-500 hover:text-[#101C36] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
              <p className="text-xs text-slate-600">
                Recording physical arrival places this consignment into branch storage and automatically triggers the Branch Arrival SMS notification when Automated Message is active.
              </p>

              {arrivalError && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-medium">
                  {arrivalError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {branches.length > 0 && (
                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">
                      Arrival Branch *
                    </label>
                    <select
                      value={arrivalBranchId}
                      onChange={(e) => setArrivalBranchId(e.target.value)}
                      className="w-full px-3 py-2 min-h-[40px] bg-white border border-[#C5D6F5] rounded-xl text-xs font-semibold text-[#101C36]"
                    >
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} ({b.code})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1">
                    Storage Shelf / Bay Location *
                  </label>
                  <input
                    type="text"
                    required
                    value={arrivalStorageLocation}
                    onChange={(e) => setArrivalStorageLocation(e.target.value)}
                    placeholder="e.g. Shelf B-4, Arrival Bay"
                    className="w-full px-3 py-2 min-h-[40px] bg-white border border-[#C5D6F5] rounded-xl text-xs text-[#101C36]"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs font-semibold text-[#101C36] cursor-pointer">
                <input
                  type="checkbox"
                  checked={arrivalIsDamaged}
                  onChange={(e) => setArrivalIsDamaged(e.target.checked)}
                  className="w-4 h-4 accent-rose-600 rounded"
                />
                <span>Flag transit damage noticed on arrival</span>
              </label>

              {arrivalIsDamaged && (
                <input
                  type="text"
                  value={arrivalDamageNotes}
                  onChange={(e) => setArrivalDamageNotes(e.target.value)}
                  placeholder="Describe arrival damage notes..."
                  className="w-full px-3 py-2 min-h-[40px] bg-white border border-rose-300 rounded-xl text-xs text-[#101C36]"
                />
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="submit"
                  disabled={arrivalSaving}
                  className="px-4 py-2 min-h-[40px] rounded-xl bg-[#2457D6] hover:bg-[#1D46B8] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {arrivalSaving ? 'Confirming Arrival...' : 'Save Arrival & Store Parcel'}
                </button>
              </div>
            </form>
          )}

          {/* Edit Form or Clean Hairline Read-only Display */}
          {isEditing ? (
            <div className="pt-5 border-t border-[#DCE6FA] space-y-5">
              <div className="flex items-center justify-between">
                <h4 className="font-bold text-[#101C36] text-sm flex items-center gap-2">
                  <Edit3 className="w-4 h-4 text-[#2457D6]" />
                  <span>Edit Consignment Details</span>
                </h4>
              </div>

              {editError && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 flex items-center gap-2 font-medium">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{editError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-[#2D3B55] mb-1.5">Receiver Name</label>
                  <input
                    type="text"
                    value={receiverName}
                    onChange={(e) => setReceiverName(e.target.value)}
                    className="w-full px-3.5 py-2.5 min-h-[42px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm text-[#101C36] placeholder:text-[#5C6F91] focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-2 focus:ring-[#2457D6]/20"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#2D3B55] mb-1.5">Receiver Phone</label>
                  <input
                    type="text"
                    value={receiverPhone}
                    onChange={(e) => setReceiverPhone(e.target.value)}
                    className="w-full px-3.5 py-2.5 min-h-[42px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm text-[#101C36] placeholder:text-[#5C6F91] focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-2 focus:ring-[#2457D6]/20"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#2D3B55] mb-1.5">Vehicle Plate</label>
                  <input
                    type="text"
                    value={vehicleNumber}
                    onChange={(e) => setVehicleNumber(e.target.value.toUpperCase())}
                    className="w-full px-3.5 py-2.5 min-h-[42px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm font-mono font-semibold text-[#101C36] placeholder:text-[#5C6F91] focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-2 focus:ring-[#2457D6]/20"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#2D3B55] mb-1.5">Storage Location</label>
                  <input
                    type="text"
                    value={storageLocation}
                    onChange={(e) => setStorageLocation(e.target.value)}
                    className="w-full px-3.5 py-2.5 min-h-[42px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm text-[#101C36] placeholder:text-[#5C6F91] focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-2 focus:ring-[#2457D6]/20"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#2D3B55] mb-1.5">Total Parcels</label>
                  <input
                    type="number"
                    min={consignment.collectedCount}
                    value={parcelCount}
                    onChange={(e) => setParcelCount(parseInt(e.target.value, 10) || 1)}
                    className="w-full px-3.5 py-2.5 min-h-[42px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm font-semibold tabular-nums text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-2 focus:ring-[#2457D6]/20"
                  />
                  <p className="text-[11px] text-[#5C6F91] mt-1 tabular-nums">
                    Minimum allowed: {consignment.collectedCount} already collected
                  </p>
                </div>
              </div>

              {/* Payment Details Editing */}
              <div className="pt-4 border-t border-[#DCE6FA] space-y-3">
                <span className="text-xs font-bold text-[#101C36] block">
                  Payment Details (Optional)
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  {/* Waybill Price Edit */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#2D3B55]">Waybill Price</span>
                      {waybillPaymentStatus && (
                        <button
                          type="button"
                          onClick={() => {
                            setWaybillPaymentStatus('');
                            setWaybillPrice('');
                          }}
                          className="text-xs text-[#5C6F91] hover:text-rose-600 underline cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#EEF4FF] rounded-xl border border-[#C5D6F5]">
                      <button
                        type="button"
                        onClick={() => {
                          if (waybillPaymentStatus === 'paid') {
                            setWaybillPaymentStatus('');
                          } else {
                            setWaybillPaymentStatus('paid');
                            setWaybillPrice('');
                          }
                        }}
                        className={`py-2 px-2 rounded-lg font-semibold text-xs transition-colors cursor-pointer ${
                          waybillPaymentStatus === 'paid'
                            ? 'bg-emerald-600 text-white shadow-2xs'
                            : 'text-[#2D3B55] hover:text-[#101C36]'
                        }`}
                      >
                        PAID
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setWaybillPaymentStatus(waybillPaymentStatus === 'not_paid' ? '' : 'not_paid');
                        }}
                        className={`py-2 px-2 rounded-lg font-semibold text-xs transition-colors cursor-pointer ${
                          waybillPaymentStatus === 'not_paid'
                            ? 'bg-amber-600 text-white shadow-2xs'
                            : 'text-[#2D3B55] hover:text-[#101C36]'
                        }`}
                      >
                        NOT PAID
                      </button>
                    </div>
                    {waybillPaymentStatus === 'not_paid' && (
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[#5C6F91] font-bold">₦</span>
                        <input
                          type="number"
                          min={0}
                          value={waybillPrice}
                          onChange={(e) => setWaybillPrice(e.target.value)}
                          placeholder="Amount due"
                          className="w-full pl-7 pr-3 py-2 min-h-[40px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs font-semibold tabular-nums text-[#101C36] placeholder:text-[#5C6F91] focus:bg-white focus:border-[#2457D6] focus:outline-none"
                        />
                      </div>
                    )}
                  </div>

                  {/* Storekeeping Price Edit */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#2D3B55]">Storekeeping Price</span>
                      {storekeepingPaymentStatus && (
                        <button
                          type="button"
                          onClick={() => {
                            setStorekeepingPaymentStatus('');
                            setStorekeepingPrice('');
                          }}
                          className="text-xs text-[#5C6F91] hover:text-rose-600 underline cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#EEF4FF] rounded-xl border border-[#C5D6F5]">
                      <button
                        type="button"
                        onClick={() => {
                          if (storekeepingPaymentStatus === 'paid') {
                            setStorekeepingPaymentStatus('');
                          } else {
                            setStorekeepingPaymentStatus('paid');
                            setStorekeepingPrice('');
                          }
                        }}
                        className={`py-2 px-2 rounded-lg font-semibold text-xs transition-colors cursor-pointer ${
                          storekeepingPaymentStatus === 'paid'
                            ? 'bg-emerald-600 text-white shadow-2xs'
                            : 'text-[#2D3B55] hover:text-[#101C36]'
                        }`}
                      >
                        PAID
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setStorekeepingPaymentStatus(storekeepingPaymentStatus === 'not_paid' ? '' : 'not_paid');
                        }}
                        className={`py-2 px-2 rounded-lg font-semibold text-xs transition-colors cursor-pointer ${
                          storekeepingPaymentStatus === 'not_paid'
                            ? 'bg-amber-600 text-white shadow-2xs'
                            : 'text-[#2D3B55] hover:text-[#101C36]'
                        }`}
                      >
                        NOT PAID
                      </button>
                    </div>
                    {storekeepingPaymentStatus === 'not_paid' && (
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[#5C6F91] font-bold">₦</span>
                        <input
                          type="number"
                          min={0}
                          value={storekeepingPrice}
                          onChange={(e) => setStorekeepingPrice(e.target.value)}
                          placeholder="Amount due"
                          className="w-full pl-7 pr-3 py-2 min-h-[40px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs font-semibold tabular-nums text-[#101C36] placeholder:text-[#5C6F91] focus:bg-white focus:border-[#2457D6] focus:outline-none"
                        />
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={isSavingEdit}
                  onClick={() => {
                    setEditError(null);
                    setIsEditing(false);
                  }}
                  className="px-4 py-2 min-h-[40px] text-xs font-semibold rounded-xl bg-[#EEF4FF] hover:bg-[#DCE6FA] border border-[#C5D6F5] text-[#101C36] cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isSavingEdit}
                  onClick={saveEdit}
                  className="px-4 py-2 min-h-[40px] text-xs font-semibold rounded-xl bg-gradient-to-r from-[#2457D6] to-[#1D46B8] text-white hover:from-[#1D46B8] hover:to-[#101C36] cursor-pointer shadow-xs disabled:opacity-50"
                >
                  {isSavingEdit ? 'Saving...' : 'Save Corrections'}
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-[#DCE6FA] border border-[#C5D6F5] rounded-2xl bg-white">
              {/* Receiver */}
              <div className="p-4">
                <span className="text-[11px] font-semibold text-[#5C6F91] block mb-1">
                  Receiver
                </span>
                <p className="font-bold text-sm text-[#101C36]">
                  {consignment.receiverName || <span className="text-[#5C6F91] font-normal">Not specified</span>}
                </p>
                {consignment.receiverPhone ? (
                  <div className="flex items-center gap-1.5 text-[#2D3B55] text-xs mt-1 tabular-nums">
                    <Phone className="w-3.5 h-3.5 text-[#2457D6]" />
                    <span>{consignment.receiverPhone}</span>
                  </div>
                ) : (
                  <p className="text-[#5C6F91] text-xs mt-1">No phone number recorded</p>
                )}
              </div>

              {/* Sender */}
              <div className="p-4">
                <span className="text-[11px] font-semibold text-[#5C6F91] block mb-1">
                  Sender
                </span>
                <p className="font-bold text-sm text-[#101C36]">
                  {consignment.senderName || <span className="text-[#5C6F91] font-normal">Walk-in Consignor</span>}
                </p>
                {consignment.senderPhone ? (
                  <div className="flex items-center gap-1.5 text-[#2D3B55] text-xs mt-1 tabular-nums">
                    <Phone className="w-3.5 h-3.5 text-[#2457D6]" />
                    <span>{consignment.senderPhone}</span>
                  </div>
                ) : (
                  <p className="text-[#5C6F91] text-xs mt-1">No phone number recorded</p>
                )}
              </div>
            </div>
          )}

          {/* Transit & Storage Info (open hairline section) */}
          <div className="pt-5 border-t border-[#DCE6FA] space-y-3">
            <h4 className="text-xs font-bold text-[#101C36] tracking-tight">
              Carrier, Location &amp; Store Details
            </h4>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
              <div>
                <span className="block text-[11px] font-medium text-[#5C6F91]">Driver</span>
                <span className="font-semibold text-[#101C36] block mt-0.5">{consignment.driverName || '—'}</span>
                {consignment.driverPhone && (
                  <span className="block text-xs text-[#5C6F91] tabular-nums">{consignment.driverPhone}</span>
                )}
              </div>
              <div>
                <span className="block text-[11px] font-medium text-[#5C6F91]">Bus / Vehicle No.</span>
                <span className="font-mono font-bold text-[#2457D6] block mt-0.5">{consignment.vehicleNumber || '—'}</span>
              </div>
              <div>
                <span className="block text-[11px] font-medium text-[#5C6F91]">Storage Location</span>
                <span className="font-medium text-[#101C36] block mt-0.5">{consignment.storageLocation}</span>
              </div>
              <div>
                <span className="block text-[11px] font-medium text-[#5C6F91]">Branch</span>
                <span className="font-medium text-[#101C36] block mt-0.5">{branch?.name || 'Main Hub'}</span>
              </div>
            </div>

            {consignment.description && (
              <div className="pt-3 border-t border-[#DCE6FA] text-xs">
                <span className="font-semibold text-[#5C6F91]">Contents: </span>
                <span className="text-[#101C36]">{consignment.description}</span>
              </div>
            )}
          </div>

          {/* Payment Details Section (if set) */}
          {(consignment.waybillPaymentStatus || consignment.storekeepingPaymentStatus) && (
            <div className="pt-5 border-t border-[#DCE6FA] space-y-3">
              <h4 className="text-xs font-bold text-[#101C36] tracking-tight">
                Payment Details
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-[#DCE6FA] border border-[#C5D6F5] rounded-2xl bg-[#EEF4FF]/60 text-xs">
                {consignment.waybillPaymentStatus && (
                  <div className="p-3.5 flex items-center justify-between">
                    <span className="font-semibold text-[#2D3B55]">Waybill Price</span>
                    {consignment.waybillPaymentStatus === 'paid' ? (
                      <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 tabular-nums">
                        <span className="w-2 h-2 rounded-full bg-emerald-600" />
                        <span>
                          {Number(consignment.waybillPrice || 0) > 0
                            ? `Paid — ₦${Number(consignment.waybillPrice).toLocaleString()}`
                            : 'Paid'}
                        </span>
                      </span>
                    ) : (
                      <span className="text-base font-bold text-[#101C36] tabular-nums">
                        ₦{Number(consignment.waybillPrice || 0).toLocaleString()}
                      </span>
                    )}
                  </div>
                )}

                {consignment.storekeepingPaymentStatus && (
                  <div className="p-3.5 flex items-center justify-between">
                    <span className="font-semibold text-[#2D3B55]">Storekeeping Price</span>
                    {consignment.storekeepingPaymentStatus === 'paid' ? (
                      <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 tabular-nums">
                        <span className="w-2 h-2 rounded-full bg-emerald-600" />
                        <span>
                          {Number(consignment.storekeepingPrice || 0) > 0
                            ? `Paid — ₦${Number(consignment.storekeepingPrice).toLocaleString()}`
                            : 'Paid'}
                        </span>
                      </span>
                    ) : (
                      <span className="text-base font-bold text-[#101C36] tabular-nums">
                        ₦{Number(consignment.storekeepingPrice || 0).toLocaleString()}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Damage Notice if present */}
          {consignment.isDamaged && (
            <div className="bg-rose-50 border border-rose-200 p-4 rounded-2xl space-y-2.5">
              <div className="flex items-center gap-2 text-rose-800 font-bold text-xs">
                <AlertTriangle className="w-4 h-4 text-rose-600" />
                <span>Damage Report Information</span>
              </div>
              <p className="text-sm text-rose-900">{consignment.damageNotes}</p>
              {consignment.damagePhotos && consignment.damagePhotos.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {consignment.damagePhotos.map((photo, i) => (
                    <img
                      key={i}
                      src={photo}
                      alt="Damage"
                      onClick={() => setActivePhoto(photo)}
                      className="w-14 h-14 object-cover rounded-xl border border-rose-300 cursor-pointer hover:opacity-90"
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Gallery Photographs */}
          {consignment.photos && consignment.photos.length > 0 && (
            <div className="pt-5 border-t border-[#DCE6FA]">
              <h4 className="text-xs font-bold text-[#101C36] mb-2.5">
                Attached Parcel Photographs ({consignment.photos.length})
              </h4>
              <div className="grid grid-cols-4 sm:grid-cols-6 gap-2.5">
                {consignment.photos.map((photo, idx) => (
                  <div
                    key={idx}
                    onClick={() => setActivePhoto(photo)}
                    className="relative group rounded-xl overflow-hidden border border-[#C5D6F5] aspect-square cursor-pointer hover:ring-2 hover:ring-[#2457D6]"
                  >
                    <img src={photo} alt={`Parcel ${idx + 1}`} className="w-full h-full object-cover" />
                    <div className="absolute inset-0 bg-[#101C36]/35 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                      <Eye className="w-5 h-5 text-white" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Footer Metadata */}
          <div className="text-xs text-[#5C6F91] pt-4 border-t border-[#DCE6FA] flex flex-wrap justify-between gap-2">
            <span>Registered by {consignment.registeredByName}</span>
            <span className="font-mono text-[#5C6F91]">{consignment.id}</span>
          </div>
        </div>
      </div>

      {/* Full Screen Image Preview Modal */}
      {activePhoto && (
        <ModalPortal onClose={() => setActivePhoto(null)}>
          <div
            onClick={() => setActivePhoto(null)}
            className="fixed inset-0 z-[115] bg-[#0B152A]/85 flex items-center justify-center p-4 backdrop-blur-xs"
          >
            <div className="relative max-w-4xl max-h-[90vh] animate-stoq-modal">
              <img src={activePhoto} alt="Full preview" className="max-w-full max-h-[85vh] rounded-2xl object-contain" />
              <button
                onClick={() => setActivePhoto(null)}
                className="absolute top-2 right-2 p-2 bg-[#101C36]/80 text-white rounded-full hover:bg-[#101C36] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
        </ModalPortal>
      )}

      {/* Delete Confirmation Modal */}
      {showDeleteConfirm && (
        <ModalPortal onClose={() => !isDeleting && setShowDeleteConfirm(false)}>
          <div
            onClick={() => !isDeleting && setShowDeleteConfirm(false)}
            className="fixed inset-0 z-[115] bg-[#0B152A]/70 backdrop-blur-xs flex items-center justify-center p-4"
          >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-[#C5D6F5] animate-stoq-modal"
          >
            <div className="flex items-start gap-3">
              <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-600 shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-[#101C36]">
                  Delete Consignment Record?
                </h3>
                <span className="font-mono text-xs font-semibold text-rose-700">
                  {consignment.code}
                </span>
              </div>
            </div>

            <p className="text-xs text-[#2D3B55] leading-relaxed">
              Permanently remove consignment{' '}
              <strong className="font-mono text-[#101C36]">{consignment.code}</strong>{' '}
              ({consignment.parcelCount} parcels brought by driver{' '}
              <strong>{consignment.driverName}</strong>)?
            </p>

            <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800">
              This removes the consignment record, parcel balance, and associated collection records permanently.
            </div>

            {deleteError && (
              <div className="p-3 bg-rose-50 border border-rose-300 rounded-xl text-xs text-rose-800 font-semibold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{deleteError}</span>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-[#DCE6FA]">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => {
                  setDeleteError(null);
                  setShowDeleteConfirm(false);
                }}
                className="px-4 py-2 min-h-[40px] text-xs font-semibold bg-[#EEF4FF] hover:bg-[#DCE6FA] border border-[#C5D6F5] text-[#101C36] rounded-xl transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={async () => {
                  try {
                    setDeleteError(null);
                    setIsDeleting(true);
                    const res = await deleteConsignment(consignment.id);
                    if (res.success) {
                      setShowDeleteConfirm(false);
                      onClose();
                    } else {
                      setDeleteError(res.error || 'Failed to delete consignment.');
                    }
                  } catch (e: any) {
                    setDeleteError(e.message || 'Error deleting consignment.');
                  } finally {
                    setIsDeleting(false);
                  }
                }}
                className="px-4 py-2 min-h-[40px] text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isDeleting ? 'Deleting...' : 'Delete Record'}</span>
              </button>
            </div>
            </div>
          </div>
        </ModalPortal>
      )}

      {/* Official Printed Receipt Modal & Preview */}
      {showReceiptModal && (
        <ModalPortal onClose={() => setShowReceiptModal(false)}>
          <div className="fixed inset-0 z-[115] bg-[#0B152A]/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 overflow-hidden">
            <div className="bg-white rounded-3xl shadow-2xl max-w-2xl w-full max-h-[92vh] flex flex-col overflow-hidden border border-[#C5D6F5] animate-stoq-modal">
            {/* Toolbar (Screen only, hidden on print) */}
            <div className="bg-stoq-navy-mesh text-white px-5 py-3.5 flex items-center justify-between print:hidden border-b border-white/10">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-[#FF922E]" />
                <span className="text-xs font-semibold text-[#C5D6F5]">
                  Official Printable Receipt
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#1D46B8] hover:to-[#0B152A] text-white rounded-xl text-xs font-semibold transition-all cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print Receipt</span>
                </button>
                <button
                  type="button"
                  onClick={handlePrintPDF}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white/10 hover:bg-white/20 text-white rounded-xl text-xs font-semibold transition-colors border border-white/20 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowReceiptModal(false)}
                  className="p-1.5 text-[#C5D6F5] hover:text-white rounded-xl hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Printable Receipt Canvas — Business requirements strictly preserved */}
            <div
              id="printable-receipt"
              className="p-6 sm:p-8 overflow-y-auto flex-1 bg-white text-slate-800 space-y-6 print:p-0 print:m-0"
            >
              {/* Receipt Header & Branding Hierarchy */}
              <div className="border-b-2 border-slate-900 pb-5 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                <div>
                  <p className="text-[10px] font-semibold tracking-widest text-slate-500 uppercase mb-1">
                    Powered by STOQWISE
                  </p>
                  <h1 className="text-2xl sm:text-3xl font-black text-slate-900 uppercase tracking-tight">
                    {activeCompany.name}
                  </h1>
                  <p className="text-sm sm:text-base font-bold text-slate-800 mt-1">
                    Phone: {activeCompany.contactPhone || 'Official Terminal Contact'}
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Terminal: {activeCompany.address || 'Central Terminal Station'}{activeCompany.state ? `, ${activeCompany.state}` : ''}
                  </p>
                </div>

                <div className="text-left sm:text-right shrink-0">
                  <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block">
                    Consignment Waybill
                  </span>
                  <div className="inline-block bg-blue-50 border border-blue-600 px-3.5 py-1.5 rounded-lg my-1">
                    <span className="font-mono text-xl sm:text-2xl font-black text-blue-900 tracking-wider">
                      {consignment.code}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Date: {new Date(consignment.receivedAt || consignment.createdAt).toLocaleString()}
                  </p>
                </div>
              </div>

              {/* Sender & Receiver Info */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs p-4 rounded-xl bg-slate-50 border border-slate-200">
                <div className="space-y-1">
                  <span className="font-bold text-blue-800 uppercase tracking-wider block text-[11px]">
                    Sender Information
                  </span>
                  <p className="font-bold text-slate-800 text-sm">
                    {consignment.senderName || 'Walk-in Sender'}
                  </p>
                  <p className="text-slate-600">
                    Phone: {consignment.senderPhone || 'Not provided'}
                  </p>
                  {consignment.fromCity && (
                    <p className="text-slate-500">Origin City: {consignment.fromCity}</p>
                  )}
                </div>

                <div className="space-y-1">
                  <span className="font-bold text-blue-800 uppercase tracking-wider block text-[11px]">
                    Receiver Information
                  </span>
                  <p className="font-bold text-slate-800 text-sm">
                    {consignment.receiverName || 'To be identified upon arrival'}
                  </p>
                  <p className="text-slate-600">
                    Phone: {consignment.receiverPhone || 'Not provided'}
                  </p>
                  {consignment.toCity && (
                    <p className="text-slate-500">Destination City: {consignment.toCity}</p>
                  )}
                </div>
              </div>

              {/* Transit & Carrier Info */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs p-3.5 rounded-xl border border-slate-200 bg-white">
                <div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">Carrier Driver</span>
                  <span className="font-semibold text-slate-800">{consignment.driverName || '—'}</span>
                  {consignment.driverPhone && (
                    <span className="block text-[11px] text-slate-500">{consignment.driverPhone}</span>
                  )}
                </div>
                <div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">Vehicle Plate</span>
                  <span className="font-mono font-bold text-slate-800">{consignment.vehicleNumber || '—'}</span>
                </div>
                <div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">Storage Location</span>
                  <span className="font-semibold text-slate-800">{consignment.storageLocation}</span>
                </div>
                <div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase block">Branch Station</span>
                  <span className="font-semibold text-slate-800">{branch?.name || 'Main Station'}</span>
                </div>
              </div>

              {/* Quantities Table */}
              <div className="border border-slate-300 rounded-xl overflow-hidden text-xs">
                <div className="bg-slate-100 border-b border-slate-300 px-4 py-2 font-bold text-slate-700 grid grid-cols-4">
                  <span className="col-span-2">Description / Contents</span>
                  <span className="text-center">Total Received</span>
                  <span className="text-right">Remaining In Store</span>
                </div>
                <div className="px-4 py-3 grid grid-cols-4 items-center">
                  <span className="col-span-2 font-medium text-slate-800">
                    {consignment.description || 'General Parcel Consignment'}
                  </span>
                  <span className="text-center font-bold text-slate-800 tabular-nums">{consignment.parcelCount} items</span>
                  <span className="text-right font-black text-blue-900 tabular-nums">{consignment.remainingCount} items</span>
                </div>
              </div>

              {/* Damaged Notice */}
              {consignment.isDamaged && (
                <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
                  <span className="font-bold">Damaged Parcel Notice: </span>
                  <span>{consignment.damageNotes || 'Inspected with transit damage noted upon arrival.'}</span>
                </div>
              )}

              {/* Payment Details Section (Omitted if neither selected; Paid without amount; Not Paid prints numeric amount only) */}
              {(consignment.waybillPaymentStatus || consignment.storekeepingPaymentStatus) && (
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-300 text-xs space-y-2.5">
                  <span className="font-bold text-slate-800 uppercase tracking-wider block">
                    Payment Details
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {consignment.waybillPaymentStatus && (
                      <div className="flex items-center justify-between bg-white px-3.5 py-2.5 rounded-lg border border-slate-200">
                        <span className="font-semibold text-slate-700">Waybill Price:</span>
                        {consignment.waybillPaymentStatus === 'paid' ? (
                          <span className="font-bold text-emerald-700 tabular-nums">
                            {Number(consignment.waybillPrice || 0) > 0
                              ? `Paid — ₦${Number(consignment.waybillPrice).toLocaleString()}`
                              : 'Paid'}
                          </span>
                        ) : (
                          <span className="font-bold text-slate-900 tabular-nums">
                            ₦{Number(consignment.waybillPrice || 0).toLocaleString()}
                          </span>
                        )}
                      </div>
                    )}

                    {consignment.storekeepingPaymentStatus && (
                      <div className="flex items-center justify-between bg-white px-3.5 py-2.5 rounded-lg border border-slate-200">
                        <span className="font-semibold text-slate-700">Storekeeping Price:</span>
                        {consignment.storekeepingPaymentStatus === 'paid' ? (
                          <span className="font-bold text-emerald-700 tabular-nums">
                            {Number(consignment.storekeepingPrice || 0) > 0
                              ? `Paid — ₦${Number(consignment.storekeepingPrice).toLocaleString()}`
                              : 'Paid'}
                          </span>
                        ) : (
                          <span className="font-bold text-slate-900 tabular-nums">
                            ₦{Number(consignment.storekeepingPrice || 0).toLocaleString()}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Parcel Photographs (Replaces signature sections) */}
              {consignment.photos && consignment.photos.length > 0 && (
                <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50">
                  <span className="font-bold text-slate-700 text-xs uppercase tracking-wider block mb-2.5">
                    Attached Parcel Photographs ({consignment.photos.length})
                  </span>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {consignment.photos.map((photo, idx) => (
                      <div key={idx} className="rounded-lg overflow-hidden border border-slate-300 aspect-square bg-white">
                        <img
                          src={photo}
                          alt={`Parcel item ${idx + 1}`}
                          className="w-full h-full object-cover"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Footer */}
              <div className="pt-4 border-t border-slate-200 text-[10px] text-slate-400 flex flex-col sm:flex-row justify-between items-center gap-1">
                <span>Waybill ID: {consignment.id}</span>
                <span>Commercial Freight &amp; Parcel Logistics</span>
              </div>
            </div>
          </div>
          </div>
        </ModalPortal>
      )}
      {!onOpenWhatsApp && (
        <WhatsAppMessageModal
          consignment={consignment}
          companyOverride={owningCompany}
          isOpen={showLocalWhatsAppModal}
          onClose={() => setShowLocalWhatsAppModal(false)}
          onNavigateToSettings={onNavigateToSettings}
        />
      )}
      </div>
    </ModalPortal>
  );
};
