import React, { useState } from 'react';
import { Consignment } from '../types';
import { useSync } from '../context/SyncContext';
import { CheckCircle2, Search, Phone, MessageCircle } from 'lucide-react';
import { hasReceiverPhoneNumber } from '../utils/whatsappUtils';

interface CollectionsViewProps {
  onOpenCollection: (consignment: Consignment) => void;
  onSelectConsignment: (consignment: Consignment) => void;
  onOpenWhatsApp?: (consignment: Consignment) => void;
}

export const CollectionsView: React.FC<CollectionsViewProps> = ({
  onOpenCollection,
  onSelectConsignment,
  onOpenWhatsApp,
}) => {
  const { consignments, branches } = useSync();
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'pending' | 'collected' | 'all'>('pending');

  const filtered = consignments.filter((c) => {
    if (filterMode === 'pending' && c.remainingCount === 0) return false;
    if (filterMode === 'collected' && c.collectedCount === 0) return false;

    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return (
        c.code.toLowerCase().includes(q) ||
        (c.receiverName ? c.receiverName.toLowerCase().includes(q) : false) ||
        (c.receiverPhone ? c.receiverPhone.includes(q) : false) ||
        (c.senderName ? c.senderName.toLowerCase().includes(q) : false) ||
        c.storageLocation.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="space-y-6">
      {/* Deep Navy Architectural Header */}
      <div className="rounded-3xl bg-stoq-navy-mesh text-white p-6 sm:p-7 shadow-lg shadow-[#101C36]/15 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-[#FF922E] flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-[#FF922E]" />
            <span>Pickup Verification</span>
          </p>
          <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight mt-1">
            Parcel Collection Management
          </h1>
          <p className="text-xs sm:text-sm text-slate-300 mt-1">
            Process partial or full customer pickups and inspect pickup audit trails.
          </p>
        </div>

        <div className="inline-flex p-1 bg-white/10 rounded-xl border border-white/15 shrink-0 overflow-x-auto max-w-full">
          {(['pending', 'collected', 'all'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setFilterMode(m)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap cursor-pointer ${
                filterMode === m
                  ? 'bg-[#2457D6] text-white shadow-sm'
                  : 'text-slate-200 hover:text-white'
              }`}
            >
              {m === 'pending'
                ? 'Awaiting Collection'
                : m === 'collected'
                ? 'Collections Made'
                : 'All Records'}
            </button>
          ))}
        </div>
      </div>

      {/* Search Bar */}
      <div className="bg-white p-4 sm:p-5 rounded-2xl border border-[#DCE6FA] shadow-2xs">
        <div className="relative">
          <Search className="w-4 h-4 text-[#2457D6] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by code (e.g. 12A456), receiver name, phone, or shelf..."
            className="w-full pl-10 pr-4 py-2.5 min-h-[44px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-3 focus:ring-[#2457D6]/15"
          />
        </div>
      </div>

      {/* Grid of Parcels */}
      {filtered.length === 0 ? (
        <div className="bg-white rounded-3xl border border-[#DCE6FA] p-12 text-center text-slate-500">
          <CheckCircle2 className="w-10 h-10 mx-auto text-[#C5D6F5] mb-2" />
          <p className="text-sm font-bold text-[#101C36]">No consignments found in this view</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((c) => {
            const branch = branches.find((b) => b.id === c.branchId);
            const dotClass =
              c.remainingCount === 0
                ? 'bg-emerald-600'
                : c.collectedCount > 0
                ? 'bg-[#FF922E]'
                : 'bg-[#2457D6]';
            const textClass =
              c.remainingCount === 0
                ? 'text-emerald-700'
                : c.collectedCount > 0
                ? 'text-[#B85908]'
                : 'text-[#2457D6]';

            return (
              <div
                key={c.id}
                className="bg-white rounded-2xl border border-[#DCE6FA] p-5 flex flex-col justify-between gap-4 hover:border-[#2457D6]/40 hover:shadow-md transition-all"
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-lg font-bold text-[#2457D6]">
                      {c.code}
                    </span>
                    <span className={`inline-flex items-center gap-1.5 text-xs font-bold tabular-nums ${textClass}`}>
                      <span className={`w-2 h-2 rounded-full ${dotClass}`} />
                      <span>
                        {c.remainingCount === 0
                          ? 'Fully Collected'
                          : `${c.collectedCount} Picked Up`}
                      </span>
                    </span>
                  </div>

                  <div>
                    <span className="text-xs text-slate-500 block">Receiver</span>
                    <h3 className="font-bold text-sm text-[#101C36] mt-0.5">
                      {c.receiverName || 'Not specified'}
                    </h3>
                    {c.receiverPhone && (
                      <div className="flex items-center gap-1 text-xs text-slate-500 mt-0.5 tabular-nums">
                        <Phone className="w-3 h-3 text-[#2457D6]" />
                        <span>{c.receiverPhone}</span>
                      </div>
                    )}
                  </div>

                  {/* Unified Hairline KPI Strip */}
                  <div className="grid grid-cols-3 divide-x divide-[#DCE6FA] text-center bg-[#EEF4FF] rounded-xl py-2.5 text-xs border border-[#C5D6F5]">
                    <div>
                      <span className="text-[11px] text-slate-500 block">Total</span>
                      <span className="font-bold text-[#101C36] tabular-nums">{c.parcelCount}</span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 block">Collected</span>
                      <span className="font-bold text-emerald-700 tabular-nums">{c.collectedCount}</span>
                    </div>
                    <div>
                      <span className="text-[11px] text-[#2457D6] font-bold block">Remaining</span>
                      <span className="font-bold text-[#2457D6] tabular-nums">{c.remainingCount}</span>
                    </div>
                  </div>

                  <div className="text-xs text-slate-500 flex justify-between items-center">
                    <span>
                      Location: <strong className="text-[#101C36] font-semibold">{c.storageLocation || 'Storehouse'}</strong>
                    </span>
                    {branch && <span className="font-mono font-bold text-[#2457D6]">{branch.code}</span>}
                  </div>
                </div>

                <div className="pt-3 border-t border-[#DCE6FA] flex items-center gap-2">
                  {c.remainingCount > 0 ? (
                    <button
                      onClick={() => onOpenCollection(c)}
                      className="flex-1 py-2 min-h-[40px] bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-colors cursor-pointer shadow-xs"
                    >
                      Record Collection
                    </button>
                  ) : (
                    <div className="flex-1 py-2 min-h-[40px] bg-[#EEF4FF] text-slate-500 rounded-xl text-xs font-semibold flex items-center justify-center">
                      Completed
                    </div>
                  )}

                  {onOpenWhatsApp && hasReceiverPhoneNumber(c.receiverPhone) && (
                    <button
                      type="button"
                      onClick={() => onOpenWhatsApp(c)}
                      className="p-2.5 min-h-[40px] bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 rounded-xl transition-colors cursor-pointer"
                      title="Send WhatsApp Arrival Notice"
                      aria-label={`Message receiver for waybill ${c.code} on WhatsApp`}
                    >
                      <MessageCircle className="w-4 h-4" />
                    </button>
                  )}

                  <button
                    onClick={() => onSelectConsignment(c)}
                    className="px-4 py-2 min-h-[40px] bg-[#EEF4FF] hover:bg-[#DCE6FA] border border-[#C5D6F5] text-[#101C36] rounded-xl text-xs font-bold transition-colors cursor-pointer"
                  >
                    Details
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
