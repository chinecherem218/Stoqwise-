import React, { useState } from 'react';
import { useSync } from '../context/SyncContext';
import { Consignment } from '../types';
import { Users2, Phone, History, Search, X } from 'lucide-react';
import { ModalPortal } from './ModalPortal';

interface ReceiversViewProps {
  onSelectConsignment: (consignment: Consignment) => void;
}

export const ReceiversView: React.FC<ReceiversViewProps> = ({ onSelectConsignment }) => {
  const { consignments } = useSync();
  const [searchTerm, setSearchTerm] = useState('');
  const [activeReceiverHistory, setActiveReceiverHistory] = useState<any>(null);

  const receiverMap = new Map<string, {
    name: string;
    phone: string;
    consignments: Consignment[];
    totalParcels: number;
    totalCollected: number;
    totalRemaining: number;
  }>();

  consignments.forEach((c) => {
    const rawName = c.receiverName?.trim() || 'Unspecified Receiver';
    const key = rawName.toLowerCase();
    if (!receiverMap.has(key)) {
      receiverMap.set(key, {
        name: rawName,
        phone: c.receiverPhone?.trim() || 'No phone',
        consignments: [],
        totalParcels: 0,
        totalCollected: 0,
        totalRemaining: 0,
      });
    }
    const rec = receiverMap.get(key)!;
    rec.consignments.push(c);
    rec.totalParcels += c.parcelCount;
    rec.totalCollected += c.collectedCount;
    rec.totalRemaining += c.remainingCount;
  });

  const receivers = Array.from(receiverMap.values()).filter((r) => {
    if (!searchTerm.trim()) return true;
    const q = searchTerm.trim().toLowerCase();
    return r.name.toLowerCase().includes(q) || r.phone.includes(q);
  });

  return (
    <div className="space-y-6">
      {/* Deep Navy Architectural Header */}
      <div className="rounded-3xl bg-stoq-navy-mesh text-white p-6 sm:p-7 shadow-lg shadow-[#101C36]/15 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-[#FF922E] flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-[#FF922E]" />
            <span>Customer Directory</span>
          </p>
          <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight mt-1">
            Receiver &amp; Customer Ledger
          </h1>
          <p className="text-xs sm:text-sm text-slate-300 mt-1">
            Shipment history and outstanding parcels awaiting collection per customer.
          </p>
        </div>

        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-[#2457D6] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search customer name or phone..."
            className="w-full pl-10 pr-3.5 py-2.5 min-h-[44px] bg-white border border-[#C5D6F5] rounded-xl text-sm text-[#101C36] placeholder:text-slate-500 focus:outline-none focus:ring-3 focus:ring-[#2457D6]/30"
          />
        </div>
      </div>

      {/* Grid */}
      {receivers.length === 0 ? (
        <div className="bg-white rounded-3xl border border-[#DCE6FA] p-12 text-center text-slate-500">
          <Users2 className="w-10 h-10 mx-auto text-[#C5D6F5] mb-2" />
          <p className="text-sm font-bold text-[#101C36]">No customers found</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {receivers.map((r) => (
            <div
              key={r.name}
              className="bg-white rounded-2xl border border-[#DCE6FA] p-5 flex flex-col justify-between gap-4 hover:border-[#2457D6]/40 hover:shadow-md transition-all"
            >
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-bold text-base text-[#101C36]">{r.name}</h3>
                    <div className="flex items-center gap-1 text-xs text-slate-500 mt-0.5 tabular-nums">
                      <Phone className="w-3 h-3 text-[#2457D6]" />
                      <span>{r.phone}</span>
                    </div>
                  </div>

                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-bold tabular-nums shrink-0 ${
                      r.totalRemaining === 0 ? 'text-emerald-700' : 'text-[#2457D6]'
                    }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full ${
                        r.totalRemaining === 0 ? 'bg-emerald-600' : 'bg-[#FF922E]'
                      }`}
                    />
                    <span>{r.totalRemaining === 0 ? 'Clear' : `${r.totalRemaining} Awaiting`}</span>
                  </span>
                </div>

                {/* Hairline KPI Strip */}
                <div className="grid grid-cols-3 divide-x divide-[#C5D6F5] text-center bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl py-2.5 text-xs">
                  <div>
                    <span className="text-[11px] text-slate-500 block">Shipments</span>
                    <span className="font-bold text-[#101C36] tabular-nums">{r.consignments.length}</span>
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-500 block">Collected</span>
                    <span className="font-bold text-emerald-700 tabular-nums">{r.totalCollected}</span>
                  </div>
                  <div>
                    <span className="text-[11px] text-[#2457D6] font-bold block">Outstanding</span>
                    <span className="font-bold text-[#2457D6] tabular-nums">{r.totalRemaining}</span>
                  </div>
                </div>
              </div>

              <div>
                <button
                  onClick={() => setActiveReceiverHistory(r)}
                  className="w-full py-2 min-h-[40px] bg-[#EEF4FF] hover:bg-[#2457D6] text-[#101C36] hover:text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <History className="w-3.5 h-3.5" />
                  <span>Inspect History ({r.consignments.length})</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Receiver Consignments Modal */}
      {activeReceiverHistory && (
        <ModalPortal onClose={() => setActiveReceiverHistory(null)}>
          <div
            onClick={() => setActiveReceiverHistory(null)}
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[100] bg-[#101C36]/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-hidden"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-3xl max-w-lg w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl border border-[#DCE6FA] animate-stoq-modal"
            >
            <div className="px-6 py-4 bg-[#101C36] text-white flex justify-between items-center">
              <div className="flex items-center gap-2.5">
                <Users2 className="w-5 h-5 text-[#FF922E]" />
                <h3 className="font-bold text-base text-white">
                  Consignments for {activeReceiverHistory.name}
                </h3>
              </div>
              <button
                onClick={() => setActiveReceiverHistory(null)}
                className="text-slate-300 hover:text-white p-1.5 rounded-xl hover:bg-white/10 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5">
              <div className="max-h-80 overflow-y-auto divide-y divide-[#EEF4FF] border border-[#DCE6FA] rounded-2xl text-xs">
                {activeReceiverHistory.consignments.map((c: any) => (
                  <div
                    key={c.id}
                    onClick={() => {
                      setActiveReceiverHistory(null);
                      onSelectConsignment(c);
                    }}
                    className="p-3.5 hover:bg-[#EEF4FF] cursor-pointer flex items-center justify-between transition-colors"
                  >
                    <div>
                      <span className="font-mono font-bold text-[#2457D6] text-sm">{c.code}</span>
                      <p className="text-slate-500 mt-0.5 tabular-nums">
                        {c.storageLocation || 'Store'} · {new Date(c.receivedAt).toLocaleDateString()}
                      </p>
                    </div>
                    <div className="text-right tabular-nums">
                      <span className="font-bold text-[#101C36]">{c.remainingCount} remaining</span>
                      <span className="text-slate-400 block">of {c.parcelCount} parcels</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
        </ModalPortal>
      )}
    </div>
  );
};
