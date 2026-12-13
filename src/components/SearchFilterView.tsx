import React, { useState } from 'react';
import { Consignment } from '../types';
import { useSync } from '../context/SyncContext';
import { useAuth } from '../context/AuthContext';
import {
  Search,
  Truck,
  MapPin,
  History,
  User,
  X,
  ScanSearch,
} from 'lucide-react';
import { ModalPortal } from './ModalPortal';

interface SearchFilterViewProps {
  onSelectConsignment: (consignment: Consignment) => void;
  onOpenScanWaybill?: () => void;
}

export const SearchFilterView: React.FC<SearchFilterViewProps> = ({
  onSelectConsignment,
  onOpenScanWaybill,
}) => {
  const { consignments, branches } = useSync();
  const { user } = useAuth();

  const [query, setQuery] = useState('');
  const [searchField, setSearchField] = useState<'all' | 'code' | 'receiver' | 'sender' | 'driver' | 'vehicle' | 'location'>('all');
  const [status, setStatus] = useState<string>('all');

  const [inspectedDriver, setInspectedDriver] = useState<string | null>(null);
  const [driverHistory, setDriverHistory] = useState<any>(null);

  const [inspectedReceiver, setInspectedReceiver] = useState<string | null>(null);
  const [receiverHistory, setReceiverHistory] = useState<any>(null);

  const filtered = consignments.filter((c) => {
    if (status !== 'all' && c.status !== status) return false;

    if (!query.trim()) return true;
    const q = query.trim().toLowerCase();

    switch (searchField) {
      case 'code':
        return c.code.toLowerCase().includes(q);
      case 'receiver':
        return (
          (c.receiverName ? c.receiverName.toLowerCase().includes(q) : false) ||
          (c.receiverPhone ? c.receiverPhone.includes(q) : false)
        );
      case 'sender':
        return (
          (c.senderName ? c.senderName.toLowerCase().includes(q) : false) ||
          (c.senderPhone ? c.senderPhone.includes(q) : false)
        );
      case 'driver':
        return (c.driverName ? c.driverName.toLowerCase().includes(q) : false) || (c.driverPhone ? c.driverPhone.includes(q) : false);
      case 'vehicle':
        return c.vehicleNumber ? c.vehicleNumber.toLowerCase().includes(q) : false;
      case 'location':
        return c.storageLocation ? c.storageLocation.toLowerCase().includes(q) : false;
      case 'all':
      default:
        return (
          c.code.toLowerCase().includes(q) ||
          (c.receiverName ? c.receiverName.toLowerCase().includes(q) : false) ||
          (c.receiverPhone ? c.receiverPhone.includes(q) : false) ||
          (c.senderName ? c.senderName.toLowerCase().includes(q) : false) ||
          (c.senderPhone ? c.senderPhone.includes(q) : false) ||
          (c.driverName ? c.driverName.toLowerCase().includes(q) : false) ||
          (c.vehicleNumber ? c.vehicleNumber.toLowerCase().includes(q) : false) ||
          (c.fromCity ? c.fromCity.toLowerCase().includes(q) : false) ||
          (c.toCity ? c.toCity.toLowerCase().includes(q) : false) ||
          (c.storageLocation ? c.storageLocation.toLowerCase().includes(q) : false)
        );
    }
  });

  const handleInspectDriver = async (name: string) => {
    setInspectedDriver(name);
    try {
      const res = await fetch(`/api/drivers/${encodeURIComponent(name)}/history`, {
        headers: {
          'x-user-id': user?.id || '',
          'x-company-id': user?.companyId || '',
        },
      });
      if (res.ok) {
        const data = await res.json();
        setDriverHistory(data.history);
      }
    } catch (e) {}
  };

  const handleInspectReceiver = async (name: string) => {
    setInspectedReceiver(name);
    try {
      const res = await fetch(`/api/receivers/${encodeURIComponent(name)}/history`, {
        headers: {
          'x-user-id': user?.id || '',
          'x-company-id': user?.companyId || '',
        },
      });
      if (res.ok) {
        const data = await res.json();
        setReceiverHistory(data.history);
      }
    } catch (e) {}
  };

  return (
    <div className="space-y-6">
      {/* Deep Navy Header */}
      <div className="rounded-3xl bg-stoq-navy-mesh text-white p-6 sm:p-7 shadow-lg shadow-[#101C36]/15 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-[#FF922E] flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-[#FF922E]" />
            <span>Deep Query Index</span>
          </p>
          <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight mt-1">
            Advanced Consignment &amp; History Search
          </h1>
          <p className="text-xs sm:text-sm text-slate-300 mt-1">
            Locate parcels by waybill code, customer names, phone numbers, drivers, or vehicle plates.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          {onOpenScanWaybill && (
            <button
              type="button"
              onClick={onOpenScanWaybill}
              className="inline-flex items-center gap-2 px-4 min-h-[42px] bg-white hover:bg-[#EEF4FF] text-[#101C36] rounded-xl text-xs font-bold transition-colors whitespace-nowrap cursor-pointer shadow-sm"
            >
              <ScanSearch className="w-4 h-4 text-[#2457D6]" />
              <span>Scan Waybill</span>
            </button>
          )}
          <span className="text-xs font-mono font-bold text-[#9EC0FF] tabular-nums shrink-0">
            {filtered.length} matching records
          </span>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white p-4 sm:p-5 rounded-2xl border border-[#DCE6FA] grid grid-cols-1 sm:grid-cols-4 gap-3 shadow-2xs">
        <div className="sm:col-span-2 relative">
          <Search className="w-4 h-4 text-[#2457D6] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search keyword..."
            className="w-full pl-10 pr-3.5 py-2.5 min-h-[44px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-3 focus:ring-[#2457D6]/15"
          />
        </div>

        <div>
          <select
            value={searchField}
            onChange={(e) => setSearchField(e.target.value as any)}
            className="w-full py-2.5 px-3 min-h-[44px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none"
          >
            <option value="all">Search All Fields</option>
            <option value="code">Consignment Code</option>
            <option value="receiver">Receiver Name/Phone</option>
            <option value="sender">Sender Name/Phone</option>
            <option value="driver">Driver Name/Phone</option>
            <option value="vehicle">Vehicle / Bus Number</option>
            <option value="location">Storage Shelf / Location</option>
          </select>
        </div>

        <div>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="w-full py-2.5 px-3 min-h-[44px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none"
          >
            <option value="all">All Statuses</option>
            <option value="dispatched">Dispatched</option>
            <option value="in_storage">In Storage</option>
            <option value="partially_collected">Partially Collected</option>
            <option value="collected">Fully Collected</option>
            <option value="damaged">Damaged</option>
          </select>
        </div>
      </div>

      {/* Results */}
      {filtered.length === 0 ? (
        <div className="bg-white rounded-3xl border border-[#DCE6FA] p-12 text-center text-slate-500">
          <Search className="w-10 h-10 mx-auto text-[#C5D6F5] mb-2" />
          <p className="text-sm font-bold text-[#101C36]">No records match your query</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((c) => {
            const branch = branches.find((b) => b.id === c.branchId);
            const dotClass =
              c.status === 'collected'
                ? 'bg-emerald-600'
                : c.status === 'partially_collected'
                ? 'bg-[#FF922E]'
                : c.status === 'damaged'
                ? 'bg-rose-600'
                : c.status === 'dispatched'
                ? 'bg-[#0F766E]'
                : 'bg-[#2457D6]';
            const textClass =
              c.status === 'collected'
                ? 'text-emerald-700'
                : c.status === 'partially_collected'
                ? 'text-[#B85908]'
                : c.status === 'damaged'
                ? 'text-rose-700'
                : c.status === 'dispatched'
                ? 'text-[#0F766E]'
                : 'text-[#2457D6]';

            return (
              <div
                key={c.id}
                onClick={() => onSelectConsignment(c)}
                className="bg-white p-5 rounded-2xl border border-[#DCE6FA] hover:border-[#2457D6]/40 hover:shadow-md transition-all cursor-pointer space-y-4"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-lg font-bold text-[#2457D6]">
                    {c.code}
                  </span>
                  <span className={`inline-flex items-center gap-1.5 text-xs font-bold capitalize ${textClass}`}>
                    <span className={`w-2 h-2 rounded-full ${dotClass}`} />
                    <span>{c.status === 'dispatched' ? 'Dispatched' : c.status.replace('_', ' ')}</span>
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-4 text-xs pt-3 border-t border-[#EEF4FF]">
                  <div>
                    <span className="text-slate-500 block">Receiver</span>
                    <p className="font-semibold text-[#101C36] mt-0.5">{c.receiverName || 'Not specified'}</p>
                    {c.receiverPhone && <p className="text-slate-500 tabular-nums">{c.receiverPhone}</p>}
                    {c.receiverName && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleInspectReceiver(c.receiverName || '');
                        }}
                        className="text-xs text-[#2457D6] hover:underline font-semibold mt-1.5 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <History className="w-3 h-3" />
                        <span>Customer History</span>
                      </button>
                    )}
                  </div>

                  <div>
                    <span className="text-slate-500 block">Carrier Driver</span>
                    <p className="font-semibold text-[#101C36] mt-0.5">{c.driverName}</p>
                    <p className="font-mono text-slate-600">{c.vehicleNumber}</p>
                    {c.driverName && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleInspectDriver(c.driverName!);
                        }}
                        className="text-xs text-[#2457D6] hover:underline font-semibold mt-1.5 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <History className="w-3 h-3" />
                        <span>Driver History</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="pt-3 border-t border-[#EEF4FF] flex items-center justify-between text-xs text-slate-600 tabular-nums">
                  <div>
                    <span className="font-bold text-[#101C36]">{c.remainingCount} remaining</span>
                    <span className="text-slate-400"> / {c.parcelCount} total</span>
                  </div>
                  <div className="flex items-center gap-1 text-slate-500">
                    <MapPin className="w-3.5 h-3.5 text-[#2457D6]" />
                    <span>{c.storageLocation || 'Store'}</span>
                    {branch && <span>({branch.code})</span>}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Driver History Modal */}
      {inspectedDriver && driverHistory && (
        <ModalPortal onClose={() => setInspectedDriver(null)}>
          <div
            onClick={() => setInspectedDriver(null)}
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
                <Truck className="w-5 h-5 text-[#FF922E]" />
                <h3 className="font-bold text-base text-white">
                  Driver History: {driverHistory.driverIdentifier}
                </h3>
              </div>
              <button
                onClick={() => setInspectedDriver(null)}
                className="text-slate-300 hover:text-white p-1.5 rounded-xl hover:bg-white/10 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5 overflow-y-auto flex-1 overscroll-contain">
              <div className="grid grid-cols-3 divide-x divide-[#C5D6F5] text-center bg-[#EEF4FF] border border-[#C5D6F5] rounded-2xl">
                <div className="py-3 px-2">
                  <span className="text-[11px] text-slate-600 font-semibold block">Trips</span>
                  <p className="text-lg font-bold text-[#101C36] tabular-nums mt-0.5">
                    {driverHistory.totalConsignments}
                  </p>
                </div>
                <div className="py-3 px-2">
                  <span className="text-[11px] text-[#2457D6] font-semibold block">Parcels</span>
                  <p className="text-lg font-bold text-[#2457D6] tabular-nums mt-0.5">
                    {driverHistory.totalParcelsBrought}
                  </p>
                </div>
                <div className="py-3 px-2">
                  <span className="text-[11px] text-rose-700 font-semibold block">Damages</span>
                  <p className="text-lg font-bold text-rose-600 tabular-nums mt-0.5">
                    {driverHistory.damagedCount}
                  </p>
                </div>
              </div>

              <div>
                <span className="text-xs font-bold text-[#101C36] block mb-1.5">Associated Vehicles</span>
                <div className="flex flex-wrap gap-2">
                  {driverHistory.associatedVehicles.map((v: string) => (
                    <span
                      key={v}
                      className="font-mono text-xs font-bold px-2.5 py-1 rounded-lg bg-[#EEF4FF] text-[#101C36] border border-[#C5D6F5]"
                    >
                      {v}
                    </span>
                  ))}
                </div>
              </div>

              <div className="pt-3 border-t border-[#DCE6FA]">
                <span className="text-xs font-bold text-[#101C36] mb-2 block">
                  Consignments Delivered ({driverHistory.consignments.length})
                </span>
                <div className="max-h-48 overflow-y-auto divide-y divide-[#EEF4FF] border border-[#DCE6FA] rounded-2xl text-xs">
                  {driverHistory.consignments.map((c: any) => (
                    <div
                      key={c.id}
                      onClick={() => {
                        setInspectedDriver(null);
                        onSelectConsignment(c);
                      }}
                      className="px-3.5 py-2.5 hover:bg-[#EEF4FF] cursor-pointer flex justify-between items-center"
                    >
                      <div>
                        <span className="font-mono font-bold text-[#2457D6]">{c.code}</span>
                        <span className="ml-2.5 text-[#101C36]">{c.receiverName}</span>
                      </div>
                      <span className="text-slate-500 tabular-nums">{c.parcelCount} parcels</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            </div>
          </div>
        </ModalPortal>
      )}

      {/* Receiver History Modal */}
      {inspectedReceiver && receiverHistory && (
        <ModalPortal onClose={() => setInspectedReceiver(null)}>
          <div
            onClick={() => setInspectedReceiver(null)}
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
                <User className="w-5 h-5 text-[#FF922E]" />
                <h3 className="font-bold text-base text-white">
                  Customer History: {receiverHistory.receiverIdentifier}
                </h3>
              </div>
              <button
                onClick={() => setInspectedReceiver(null)}
                className="text-slate-300 hover:text-white p-1.5 rounded-xl hover:bg-white/10 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5 overflow-y-auto flex-1 overscroll-contain">
              <div className="grid grid-cols-3 divide-x divide-[#C5D6F5] text-center bg-[#EEF4FF] border border-[#C5D6F5] rounded-2xl">
                <div className="py-3 px-2">
                  <span className="text-[11px] text-slate-600 font-semibold block">Total</span>
                  <p className="text-lg font-bold text-[#101C36] tabular-nums mt-0.5">{receiverHistory.totalParcels}</p>
                </div>
                <div className="py-3 px-2">
                  <span className="text-[11px] text-emerald-700 font-semibold block">Collected</span>
                  <p className="text-lg font-bold text-emerald-700 tabular-nums mt-0.5">
                    {receiverHistory.totalCollected}
                  </p>
                </div>
                <div className="py-3 px-2">
                  <span className="text-[11px] text-[#2457D6] font-semibold block">Outstanding</span>
                  <p className="text-lg font-bold text-[#2457D6] tabular-nums mt-0.5">
                    {receiverHistory.totalRemaining}
                  </p>
                </div>
              </div>

              <div className="pt-3 border-t border-[#DCE6FA]">
                <span className="text-xs font-bold text-[#101C36] mb-2 block">
                  Consignments ({receiverHistory.consignments.length})
                </span>
                <div className="max-h-48 overflow-y-auto divide-y divide-[#EEF4FF] border border-[#DCE6FA] rounded-2xl text-xs">
                  {receiverHistory.consignments.map((c: any) => (
                    <div
                      key={c.id}
                      onClick={() => {
                        setInspectedReceiver(null);
                        onSelectConsignment(c);
                      }}
                      className="px-3.5 py-2.5 hover:bg-[#EEF4FF] cursor-pointer flex justify-between items-center"
                    >
                      <div>
                        <span className="font-mono font-bold text-[#2457D6]">{c.code}</span>
                        <span className="ml-2.5 text-slate-600">{c.storageLocation}</span>
                      </div>
                      <span className="font-bold text-[#101C36] tabular-nums">
                        {c.remainingCount} / {c.parcelCount}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            </div>
          </div>
        </ModalPortal>
      )}
    </div>
  );
};
