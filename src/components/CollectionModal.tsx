import React, { useState, useEffect } from 'react';
import { Consignment } from '../types';
import { useSync } from '../context/SyncContext';
import { X, CheckCircle2, AlertTriangle, CreditCard } from 'lucide-react';
import { ModalPortal } from './ModalPortal';

interface CollectionModalProps {
  consignment: Consignment | null;
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

export const CollectionModal: React.FC<CollectionModalProps> = ({
  consignment,
  isOpen,
  onClose,
  onSuccess,
}) => {
  const { recordCollection } = useSync();
  const [quantity, setQuantity] = useState<number>(1);
  const [collectorName, setCollectorName] = useState('');
  const [collectorPhone, setCollectorPhone] = useState('');

  // Optional payment collected at pickup (for unpaid balances)
  const [markWaybillPaid, setMarkWaybillPaid] = useState(false);
  const [waybillAmountPaid, setWaybillAmountPaid] = useState('');
  const [markStorekeepingPaid, setMarkStorekeepingPaid] = useState(false);
  const [storekeepingAmountPaid, setStorekeepingAmountPaid] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && consignment) {
      setQuantity(1);
      setCollectorName(consignment.receiverName || '');
      setCollectorPhone(consignment.receiverPhone || '');
      setMarkWaybillPaid(false);
      setWaybillAmountPaid(
        consignment.waybillPrice !== undefined && consignment.waybillPrice !== null
          ? String(consignment.waybillPrice)
          : ''
      );
      setMarkStorekeepingPaid(false);
      setStorekeepingAmountPaid(
        consignment.storekeepingPrice !== undefined && consignment.storekeepingPrice !== null
          ? String(consignment.storekeepingPrice)
          : ''
      );
      setError(null);
    }
  }, [isOpen, consignment]);

  if (!isOpen || !consignment) return null;

  const canPayWaybill = consignment.waybillPaymentStatus !== 'paid';
  const canPayStorekeeping = consignment.storekeepingPaymentStatus !== 'paid';
  const showPickupPaymentSection = canPayWaybill || canPayStorekeeping;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const qty = Math.floor(quantity);
    if (qty < 1) {
      setError('Collection quantity must be at least 1.');
      return;
    }

    if (qty > consignment.remainingCount) {
      setError(
        `Cannot collect ${qty} parcels. Only ${consignment.remainingCount} parcel(s) remaining in store.`
      );
      return;
    }

    if (markWaybillPaid && (!waybillAmountPaid.trim() || isNaN(Number(waybillAmountPaid)) || Number(waybillAmountPaid) < 0)) {
      setError('Enter a valid Naira amount for Waybill payment.');
      return;
    }
    if (
      markStorekeepingPaid &&
      (!storekeepingAmountPaid.trim() || isNaN(Number(storekeepingAmountPaid)) || Number(storekeepingAmountPaid) < 0)
    ) {
      setError('Enter a valid Naira amount for Storekeeping payment.');
      return;
    }

    setLoading(true);

    try {
      const result = await recordCollection(consignment.id, {
        quantity: qty,
        collectorName: collectorName.trim() || undefined,
        collectorPhone: collectorPhone.trim() || undefined,
        markWaybillPaid: canPayWaybill && markWaybillPaid ? true : undefined,
        waybillAmountPaid:
          canPayWaybill && markWaybillPaid && waybillAmountPaid.trim()
            ? Number(waybillAmountPaid)
            : undefined,
        markStorekeepingPaid: canPayStorekeeping && markStorekeepingPaid ? true : undefined,
        storekeepingAmountPaid:
          canPayStorekeeping && markStorekeepingPaid && storekeepingAmountPaid.trim()
            ? Number(storekeepingAmountPaid)
            : undefined,
      });
      if (!result.success) {
        setError(result.error || 'Failed to record collection');
        setLoading(false);
        return;
      }

      if (onSuccess) onSuccess();
      onClose();
    } catch (err: any) {
      setError(err.message || 'Error occurred while recording collection');
    } finally {
      setLoading(false);
    }
  };

  const isFullCollection = quantity === consignment.remainingCount;

  return (
    <ModalPortal onClose={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        className="fixed inset-0 z-[110] overflow-hidden bg-[#0B152A]/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
      >
        <div className="bg-white rounded-3xl shadow-2xl max-w-md w-full max-h-[90vh] flex flex-col overflow-hidden border border-[#C5D6F5] animate-stoq-modal">
          {/* Deep Navy Modal Header */}
          <div className="bg-stoq-navy-mesh text-white px-6 py-5 flex items-center justify-between border-b border-white/10">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-emerald-500/20 border border-emerald-400/30 text-emerald-300 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-base text-white leading-tight">Record Collection</h3>
                <p className="text-xs text-[#C5D6F5] mt-0.5">
                  Waybill <span className="font-mono font-bold text-[#FF922E]">{consignment.code}</span>
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="text-[#C5D6F5] hover:text-white p-2 rounded-xl hover:bg-white/10 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Form Body */}
          <form onSubmit={handleSubmit} className="p-6 space-y-5 bg-white overflow-y-auto flex-1 overscroll-contain">
            {error && (
              <div className="bg-rose-50 border border-rose-200 text-rose-700 px-4 py-2.5 rounded-xl text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {/* Unified Soft-Blue Hairline KPI Strip */}
            <div className="grid grid-cols-3 divide-x divide-[#DCE6FA] text-center rounded-2xl bg-[#EEF4FF]/80 border border-[#C5D6F5]">
              <div className="py-3.5 px-2">
                <span className="text-[11px] font-semibold text-[#5C6F91] block">Received</span>
                <p className="text-lg font-bold text-[#101C36] tabular-nums mt-0.5">{consignment.parcelCount}</p>
              </div>
              <div className="py-3.5 px-2">
                <span className="text-[11px] font-semibold text-[#5C6F91] block">Collected</span>
                <p className="text-lg font-bold text-[#2D3B55] tabular-nums mt-0.5">{consignment.collectedCount}</p>
              </div>
              <div className="py-3.5 px-2">
                <span className="text-[11px] font-semibold text-[#2457D6] block">Remaining</span>
                <p className="text-lg font-bold text-[#2457D6] tabular-nums mt-0.5">{consignment.remainingCount}</p>
              </div>
            </div>

            {/* Quantity Collected Input */}
            <div>
              <div className="flex justify-between items-center mb-2">
                <label className="text-xs font-semibold text-[#101C36]">
                  Quantity Collected *
                </label>
                <button
                  type="button"
                  onClick={() => setQuantity(consignment.remainingCount)}
                  className="text-xs text-[#2457D6] font-semibold hover:underline cursor-pointer tabular-nums"
                >
                  Collect All ({consignment.remainingCount})
                </button>
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                  className="w-11 h-11 rounded-xl bg-[#EEF4FF] hover:bg-[#DCE6FA] border border-[#C5D6F5] text-[#101C36] font-bold text-xl cursor-pointer transition-colors"
                >
                  −
                </button>
                <input
                  type="number"
                  min={1}
                  max={consignment.remainingCount}
                  value={quantity}
                  onChange={(e) =>
                    setQuantity(
                      Math.min(
                        consignment.remainingCount,
                        Math.max(1, parseInt(e.target.value, 10) || 1)
                      )
                    )
                  }
                  className="flex-1 text-center font-bold text-2xl h-11 px-3 bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-[#101C36] tabular-nums focus:bg-white focus:border-[#2457D6] focus:ring-2 focus:ring-[#2457D6]/20 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setQuantity((q) => Math.min(consignment.remainingCount, q + 1))}
                  className="w-11 h-11 rounded-xl bg-[#EEF4FF] hover:bg-[#DCE6FA] border border-[#C5D6F5] text-[#101C36] font-bold text-xl cursor-pointer transition-colors"
                >
                  +
                </button>
              </div>

              <div className="flex justify-between text-xs text-[#5C6F91] mt-2.5 tabular-nums">
                <span>Remaining after collection</span>
                <span className="font-semibold text-[#101C36]">
                  {Math.max(0, consignment.remainingCount - quantity)} parcels
                </span>
              </div>
            </div>

            {/* Optional Collector Details */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[#DCE6FA]">
              <div>
                <label className="block text-[11px] font-semibold text-[#2D3B55] mb-1">
                  Collector Name (Optional)
                </label>
                <input
                  type="text"
                  value={collectorName}
                  onChange={(e) => setCollectorName(e.target.value)}
                  placeholder="Person picking up"
                  className="w-full px-3 py-2 min-h-[38px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#2D3B55] mb-1">
                  Collector Phone (Optional)
                </label>
                <input
                  type="tel"
                  value={collectorPhone}
                  onChange={(e) => setCollectorPhone(e.target.value)}
                  placeholder="Collector phone"
                  className="w-full px-3 py-2 min-h-[38px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none"
                />
              </div>
            </div>

            {/* Optional Payment Collected at Pickup */}
            {showPickupPaymentSection && (
              <div className="p-3.5 rounded-2xl bg-[#EEF4FF]/70 border border-[#C5D6F5] space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#101C36] flex items-center gap-1.5">
                    <CreditCard className="w-3.5 h-3.5 text-[#2457D6]" />
                    <span>Payment Collected at Pickup</span>
                  </span>
                  <span className="text-[11px] text-[#5C6F91]">Optional</span>
                </div>

                {canPayWaybill && (
                  <div className="space-y-1.5">
                    <label className="flex items-center gap-2 text-xs font-semibold text-[#101C36] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={markWaybillPaid}
                        onChange={(e) => setMarkWaybillPaid(e.target.checked)}
                        className="w-4 h-4 accent-[#2457D6] rounded"
                      />
                      <span>
                        Mark Waybill Paid
                        {consignment.waybillPaymentStatus === 'not_paid' && Number(consignment.waybillPrice || 0) > 0
                          ? ` (Due: ₦${Number(consignment.waybillPrice).toLocaleString()})`
                          : ''}
                      </span>
                    </label>
                    {markWaybillPaid && (
                      <div className="relative">
                        <span className="absolute left-3 top-2 text-[#5C6F91] text-xs font-bold">₦</span>
                        <input
                          type="number"
                          min={0}
                          step="any"
                          required
                          value={waybillAmountPaid}
                          onChange={(e) => setWaybillAmountPaid(e.target.value)}
                          placeholder="Amount collected (₦)"
                          className="w-full pl-7 pr-3 py-1.5 min-h-[36px] bg-white border border-[#C5D6F5] rounded-xl text-xs font-bold tabular-nums text-[#101C36] focus:border-[#2457D6] focus:outline-none"
                        />
                      </div>
                    )}
                  </div>
                )}

                {canPayStorekeeping && (
                  <div className="space-y-1.5">
                    <label className="flex items-center gap-2 text-xs font-semibold text-[#101C36] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={markStorekeepingPaid}
                        onChange={(e) => setMarkStorekeepingPaid(e.target.checked)}
                        className="w-4 h-4 accent-[#2457D6] rounded"
                      />
                      <span>
                        Mark Storekeeping Paid
                        {consignment.storekeepingPaymentStatus === 'not_paid' &&
                        Number(consignment.storekeepingPrice || 0) > 0
                          ? ` (Due: ₦${Number(consignment.storekeepingPrice).toLocaleString()})`
                          : ''}
                      </span>
                    </label>
                    {markStorekeepingPaid && (
                      <div className="relative">
                        <span className="absolute left-3 top-2 text-[#5C6F91] text-xs font-bold">₦</span>
                        <input
                          type="number"
                          min={0}
                          step="any"
                          required
                          value={storekeepingAmountPaid}
                          onChange={(e) => setStorekeepingAmountPaid(e.target.value)}
                          placeholder="Amount collected (₦)"
                          className="w-full pl-7 pr-3 py-1.5 min-h-[36px] bg-white border border-[#C5D6F5] rounded-xl text-xs font-bold tabular-nums text-[#101C36] focus:border-[#2457D6] focus:outline-none"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-[#DCE6FA]">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 min-h-[42px] bg-[#EEF4FF] hover:bg-[#DCE6FA] border border-[#C5D6F5] rounded-xl text-[#101C36] font-semibold text-sm cursor-pointer transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={loading || consignment.remainingCount <= 0}
                className="px-5 py-2 min-h-[42px] bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#1D46B8] hover:to-[#101C36] text-white rounded-xl font-semibold text-sm transition-all disabled:opacity-50 cursor-pointer shadow-xs"
              >
                {loading ? 'Saving...' : isFullCollection ? 'Save Full Collection' : 'Save Collection'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </ModalPortal>
  );
};
