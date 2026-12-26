import React, { useState } from 'react';
import { Consignment } from '../types';
import { useSync } from '../context/SyncContext';
import { useAuth } from '../context/AuthContext';
import {
  Package,
  Search,
  FileSpreadsheet,
  PlusCircle,
  ArrowRight,
} from 'lucide-react';
import { ExcelExportModal } from './ExcelExportModal';

interface ConsignmentListViewProps {
  onSelectConsignment: (consignment: Consignment) => void;
  onOpenRegister: () => void;
  selectedBranchId: string;
  onNavigateToBilling?: () => void;
}

export const ConsignmentListView: React.FC<ConsignmentListViewProps> = ({
  onSelectConsignment,
  onOpenRegister,
  selectedBranchId,
  onNavigateToBilling,
}) => {
  const { subscription } = useAuth();
  const {
    consignments,
    hasMoreConsignments,
    loadingMoreConsignments,
    loadMoreConsignments,
    branches,
  } = useSync();

  const hasFullAccess = subscription ? subscription.hasFullAccess : true;

  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [branchFilter, setBranchFilter] = useState<string>(selectedBranchId || 'all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);

  // Filter consignments
  const filtered = consignments.filter((c) => {

    if (branchFilter !== 'all' && c.branchId !== branchFilter && c.originBranchId !== branchFilter) {
      return false;
    }

    if (statusFilter !== 'all') {
      const effectiveStatus = c.status === 'dispatched' ? 'in_storage' : c.status;
      if (statusFilter === 'damaged' && !c.isDamaged && effectiveStatus !== 'damaged') return false;
      if (statusFilter !== 'damaged' && effectiveStatus !== statusFilter) return false;
    }

    if (searchTerm.trim()) {
      const q = searchTerm.trim().toLowerCase();
      return (
        c.code.toLowerCase().includes(q) ||
        (c.receiverName ? c.receiverName.toLowerCase().includes(q) : false) ||
        (c.receiverPhone ? c.receiverPhone.toLowerCase().includes(q) : false) ||
        (c.senderName ? c.senderName.toLowerCase().includes(q) : false) ||
        (c.senderPhone ? c.senderPhone.toLowerCase().includes(q) : false) ||
        (c.driverName ? c.driverName.toLowerCase().includes(q) : false) ||
        (c.vehicleNumber ? c.vehicleNumber.toLowerCase().includes(q) : false) ||
        (c.fromCity ? c.fromCity.toLowerCase().includes(q) : false) ||
        (c.toCity ? c.toCity.toLowerCase().includes(q) : false) ||
        (c.storageLocation ? c.storageLocation.toLowerCase().includes(q) : false) ||
        (c.description ? c.description.toLowerCase().includes(q) : false)
      );
    }

    return true;
  });

  const toggleSelectRow = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const allFilteredSelected =
    filtered.length > 0 && filtered.every((c) => selectedIds.includes(c.id));

  const toggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      const filteredSet = new Set(filtered.map((c) => c.id));
      setSelectedIds((prev) => prev.filter((id) => !filteredSet.has(id)));
    } else {
      const merged = new Set([...selectedIds, ...filtered.map((c) => c.id)]);
      setSelectedIds(Array.from(merged));
    }
  };

  const getStatusIndicator = (c: Consignment) => {
    if (c.status === 'collected') {
      return { dot: 'bg-emerald-600', text: 'text-emerald-700', label: 'Collected' };
    }
    if (c.status === 'partially_collected') {
      return { dot: 'bg-indigo-600', text: 'text-indigo-700', label: 'Partially Collected' };
    }
    if (c.status === 'damaged') {
      return { dot: 'bg-rose-600', text: 'text-rose-700', label: 'Damaged' };
    }
    if (c.status === 'dispatched' || c.status === 'in_storage') {
      return { dot: 'bg-[#2457D6]', text: 'text-[#2457D6]', label: 'In Storage' };
    }
    return { dot: 'bg-[#2457D6]', text: 'text-[#2457D6]', label: 'In Storage' };
  };

  return (
    <div className="space-y-6">
      {/* Deep Navy Architectural Header */}
      <div className="rounded-3xl bg-stoq-navy-mesh text-white p-6 sm:p-7 shadow-lg shadow-[#101C36]/15 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-[#FF922E] flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-[#FF922E]" />
            <span>Master Registry</span>
          </p>
          <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight mt-1">
            Consignments &amp; Parcel Manifest
          </h1>
          <p className="text-xs sm:text-sm text-slate-300 mt-1 tabular-nums">
            Showing {filtered.length} of {consignments.length} recorded company waybills
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setIsExportModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[42px] bg-white hover:bg-[#EEF4FF] text-[#101C36] rounded-xl text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-sm"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
            <span>
              Export Excel{selectedIds.length > 0 ? ` (${selectedIds.length})` : ''}
            </span>
          </button>
          <button
            type="button"
            onClick={hasFullAccess ? onOpenRegister : onNavigateToBilling || onOpenRegister}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[42px] bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#2F66EE] hover:to-[#2457D6] text-white rounded-xl text-xs font-bold transition-all whitespace-nowrap shrink-0 cursor-pointer shadow-md shadow-[#2457D6]/30"
          >
            <PlusCircle className="w-4 h-4 text-[#FF922E]" />
            <span>{hasFullAccess ? 'Direct Depot Intake' : 'Subscribe to Register'}</span>
          </button>
        </div>
      </div>

      {/* Unified Filter & Manifest Surface */}
      <div className="bg-white rounded-3xl border border-[#DCE6FA] overflow-hidden shadow-xs">
        {/* Filters */}
        <div className="p-5 sm:p-6 border-b border-[#DCE6FA]">
          {/* Search & Filter Row */}
          <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <div className="sm:col-span-2 relative">
              <Search className="w-4 h-4 text-[#2457D6] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search code, route, receiver, sender, phone, or driver..."
                className="w-full pl-10 pr-3.5 py-2.5 min-h-[44px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-3 focus:ring-[#2457D6]/15"
              />
            </div>

            <div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="w-full py-2.5 px-3 min-h-[44px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none"
              >
                <option value="all">All Statuses</option>
                <option value="in_storage">In Storage</option>
                <option value="partially_collected">Partially Collected</option>
                <option value="collected">Collected (Full)</option>
                <option value="damaged">Damaged Parcels</option>
              </select>
            </div>

            <div>
              <select
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
                className="w-full py-2.5 px-3 min-h-[44px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none"
              >
                <option value="all">All Branches</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} [{b.code}]
                  </option>
                ))}
              </select>
            </div>

            <div>
              <button
                type="button"
                onClick={() => {
                  setSearchTerm('');
                  setStatusFilter('all');
                  setBranchFilter('all');
                }}
                className="w-full py-2.5 px-3 min-h-[44px] bg-[#EEF4FF] hover:bg-[#DCE6FA] border border-[#C5D6F5] rounded-xl text-xs font-bold text-[#101C36] transition-colors cursor-pointer"
              >
                Reset Filters
              </button>
            </div>
          </div>
        </div>

        {/* Consignments Table or Empty State */}
        {filtered.length === 0 ? (
          <div className="p-12 text-center text-slate-500">
            <Package className="w-10 h-10 mx-auto text-[#C5D6F5] mb-2.5" />
            <p className="text-sm font-bold text-[#101C36]">No matching consignments found</p>
            <p className="text-xs text-slate-500 mt-1">
              Try adjusting your search keywords or resetting active filters.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#EEF4FF]/60 text-slate-600 text-[11px] uppercase font-bold tracking-wider border-b border-[#DCE6FA]">
                <tr>
                  <th className="py-3.5 pl-5 pr-2 w-10">
                    <input
                      type="checkbox"
                      checked={allFilteredSelected}
                      onChange={toggleSelectAllFiltered}
                      aria-label="Select all visible consignments"
                      className="w-4 h-4 rounded text-[#2457D6] border-slate-400 cursor-pointer"
                    />
                  </th>
                  <th className="py-3.5 px-4">Waybill</th>
                  <th className="py-3.5 px-4">Route</th>
                  <th className="py-3.5 px-4">Receiver</th>
                  <th className="py-3.5 px-4">Sender</th>
                  <th className="py-3.5 px-4">Driver &amp; Bus</th>
                  <th className="py-3.5 px-4 text-right">Remaining</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF4FF]">
                {filtered.map((c) => {
                  const isTempCode = c.code.toUpperCase().startsWith('TEMP-');
                  const st = getStatusIndicator(c);
                  const isChecked = selectedIds.includes(c.id);
                  return (
                    <tr
                      key={c.id}
                      onClick={() => onSelectConsignment(c)}
                      className={`hover:bg-[#EEF4FF]/65 cursor-pointer transition-colors ${
                        isChecked ? 'bg-[#EEF4FF]/80' : ''
                      }`}
                    >
                      <td className="py-3.5 pl-5 pr-2" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelectRow(c.id)}
                          aria-label={`Select waybill ${c.code}`}
                          className="w-4 h-4 rounded text-[#2457D6] border-slate-400 cursor-pointer"
                        />
                      </td>
                      <td className="py-3.5 px-4 font-mono font-bold text-sm whitespace-nowrap">
                        <span className={isTempCode ? 'text-amber-700' : 'text-[#2457D6]'}>
                          {c.code}
                        </span>
                        {isTempCode && (
                          <span className="block font-sans text-[10px] font-semibold text-amber-600 mt-0.5">
                            Pending sync
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-1.5 font-semibold text-[#101C36] text-xs whitespace-nowrap">
                          <span>{c.fromCity || 'Origin'}</span>
                          <ArrowRight className="w-3 h-3 text-[#FF922E]" />
                          <span className="text-[#2457D6]">{c.toCity || 'Destination'}</span>
                        </div>
                        <span className="text-xs text-slate-500 block mt-0.5 truncate max-w-[180px]">
                          {c.description || 'General goods'}
                        </span>
                      </td>
                      <td className="py-3.5 px-4">
                        <p className="font-semibold text-[#101C36] text-xs sm:text-sm">
                          {c.receiverName || 'Unspecified'}
                        </p>
                        {c.receiverPhone && (
                          <p className="text-xs text-slate-500 tabular-nums">{c.receiverPhone}</p>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <p className="font-medium text-[#101C36] text-xs sm:text-sm">
                          {c.senderName || 'Walk-in'}
                        </p>
                        {c.senderPhone && (
                          <p className="text-xs text-slate-500 tabular-nums">{c.senderPhone}</p>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <p className="text-[#101C36] font-medium text-xs sm:text-sm">
                          {c.driverName || 'Unassigned'}
                        </p>
                        <p className="font-mono text-xs text-slate-500">
                          {c.vehicleNumber ? `Bus #${c.vehicleNumber}` : 'No vehicle assigned'}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 text-right tabular-nums whitespace-nowrap">
                        <span className="font-bold text-[#101C36]">{c.remainingCount}</span>
                        <span className="text-xs text-slate-400"> / {c.parcelCount}</span>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span className={`inline-flex items-center gap-1.5 text-xs font-semibold capitalize ${st.text}`}>
                          <span className={`w-2 h-2 rounded-full ${st.dot}`} />
                          <span>{st.label}</span>
                        </span>
                        {c.isDamaged && c.status !== 'damaged' && (
                          <span className="block text-[11px] text-rose-600 font-semibold mt-0.5">
                            Damaged
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => onSelectConsignment(c)}
                            className="px-3.5 py-1.5 bg-[#EEF4FF] hover:bg-[#2457D6] text-[#2457D6] hover:text-white font-bold text-xs rounded-xl transition-colors whitespace-nowrap cursor-pointer"
                          >
                            Inspect
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {hasMoreConsignments && (
              <div className="p-4 border-t border-[#DCE6FA] bg-[#EEF4FF]/50 flex justify-center">
                <button
                  type="button"
                  disabled={loadingMoreConsignments}
                  onClick={loadMoreConsignments}
                  className="px-5 py-2.5 min-h-[40px] rounded-xl bg-white hover:bg-[#DCE6FA] border border-[#C5D6F5] text-xs font-bold text-[#2457D6] cursor-pointer disabled:opacity-50"
                >
                  {loadingMoreConsignments ? 'Loading older waybills...' : 'Load Older Waybills'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <ExcelExportModal
        isOpen={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
        selectedIds={selectedIds}
        onNavigateToBilling={onNavigateToBilling}
      />
    </div>
  );
};
