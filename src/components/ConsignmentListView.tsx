import React, { useState } from 'react';
import { Consignment } from '../types';
import { useSync } from '../context/SyncContext';
import { useAuth } from '../context/AuthContext';
import {
  Package,
  Search,
  FileSpreadsheet,
  PlusCircle,
  Truck,
  AlertTriangle,
  ArrowRight,
  Clock,
  X,
  ScanSearch,
} from 'lucide-react';
import { ModalPortal } from './ModalPortal';
import { ExcelExportModal } from './ExcelExportModal';

interface ConsignmentListViewProps {
  onSelectConsignment: (consignment: Consignment) => void;
  onOpenRegister: () => void;
  onOpenScanWaybill?: () => void;
  selectedBranchId: string;
  onNavigateToBilling?: () => void;
}

export const ConsignmentListView: React.FC<ConsignmentListViewProps> = ({
  onSelectConsignment,
  onOpenRegister,
  onOpenScanWaybill,
  selectedBranchId,
  onNavigateToBilling,
}) => {
  const { user, subscription } = useAuth();
  const {
    consignments,
    hasMoreConsignments,
    loadingMoreConsignments,
    loadMoreConsignments,
    branches,
    drivers,
    vehicles,
    refreshData,
    lookupDriverByMotor,
  } = useSync();

  const hasFullAccess = subscription ? subscription.hasFullAccess : true;

  const [activeViewMode, setActiveViewMode] = useState<'manifest' | 'pre_registrations'>('manifest');
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [branchFilter, setBranchFilter] = useState<string>(selectedBranchId || 'all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);

  // Verify & Dispatch Modal State
  const [verifyingConsignment, setVerifyingConsignment] = useState<Consignment | null>(null);
  const [assignDriverName, setAssignDriverName] = useState('');
  const [assignDriverPhone, setAssignDriverPhone] = useState('');
  const [assignVehicleNumber, setAssignVehicleNumber] = useState('');
  const [assignLookupStatus, setAssignLookupStatus] = useState<'idle' | 'checking' | 'matched' | 'unregistered'>('idle');
  const [assignLookupNote, setAssignLookupNote] = useState<string | null>(null);
  const [assignDestBranchId, setAssignDestBranchId] = useState('');
  const [verifiedParcelCount, setVerifiedParcelCount] = useState<number>(1);
  const [verifiedDescription, setVerifiedDescription] = useState('');
  const [dispatching, setDispatching] = useState(false);
  const [dispatchError, setDispatchError] = useState<string | null>(null);

  // Quick code search input for customer arrival
  const [directCodeLookup, setDirectCodeLookup] = useState('');
  const [directLookupError, setDirectLookupError] = useState<string | null>(null);

  // Pending Customer Registrations
  const pendingCustomerRegistrations = consignments.filter(
    (c) => c.status === 'customer_registered'
  );

  // Filter consignments
  const filtered = consignments.filter((c) => {
    if (activeViewMode === 'pre_registrations') {
      if (c.status !== 'customer_registered') return false;
    }

    if (branchFilter !== 'all' && c.branchId !== branchFilter && c.originBranchId !== branchFilter) {
      return false;
    }

    if (statusFilter !== 'all') {
      if (statusFilter === 'damaged' && !c.isDamaged && c.status !== 'damaged') return false;
      if (statusFilter !== 'damaged' && c.status !== statusFilter) return false;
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

  const handleOpenVerifyModal = (c: Consignment) => {
    setVerifyingConsignment(c);
    setVerifiedParcelCount(c.parcelCount);
    setVerifiedDescription(c.description);
    setAssignDriverName(c.driverName && c.driverName !== 'Pending Depot Verification' ? c.driverName : drivers[0]?.fullName || '');
    setAssignDriverPhone(c.driverPhone || drivers[0]?.phoneNumber || '');
    setAssignVehicleNumber(c.vehicleNumber && c.vehicleNumber !== 'Pending Bus Assignment' ? c.vehicleNumber : vehicles[0]?.vehicleNumber || '');
    setAssignLookupStatus('idle');
    setAssignLookupNote(null);
    setAssignDestBranchId(c.destinationBranchId || branches.find((b) => b.id !== c.branchId)?.id || branches[0]?.id || '');
    setDispatchError(null);
  };

  const handleConfirmAssignMotor = async () => {
    const clean = assignVehicleNumber.trim().toUpperCase();
    if (!clean) return;
    setAssignLookupStatus('checking');
    setAssignLookupNote(null);
    const res = await lookupDriverByMotor(clean);
    if (res.matched && res.driver) {
      setAssignDriverName(res.driver.fullName);
      setAssignDriverPhone(res.driver.phoneNumber || '');
      setAssignLookupStatus('matched');
      setAssignLookupNote(`Recognized: ${res.driver.fullName}${res.driver.phoneNumber ? ` (${res.driver.phoneNumber})` : ''}`);
    } else {
      if (assignLookupStatus === 'matched') {
        setAssignDriverName('');
        setAssignDriverPhone('');
      }
      setAssignLookupStatus('unregistered');
      setAssignLookupNote('Unregistered motor number — enter driver name and phone manually.');
    }
  };

  const handleDirectLookup = (e: React.FormEvent) => {
    e.preventDefault();
    if (!directCodeLookup.trim()) return;
    setDirectLookupError(null);
    const clean = directCodeLookup.trim().toUpperCase();
    const found = consignments.find((c) => c.code.toUpperCase() === clean);
    if (found) {
      if (found.status === 'customer_registered') {
        handleOpenVerifyModal(found);
      } else {
        onSelectConsignment(found);
      }
      setDirectCodeLookup('');
    } else {
      setDirectLookupError(`Waybill code '${clean}' was not found in your company database.`);
    }
  };

  const handleDispatchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifyingConsignment || !user) return;

    if (!assignDestBranchId) {
      setDispatchError('Please select destination receiving branch.');
      return;
    }

    setDispatching(true);
    setDispatchError(null);

    try {
      const res = await fetch(`/api/consignments/${verifyingConsignment.id}/verify-dispatch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': user.id,
          'x-company-id': user.companyId,
        },
        body: JSON.stringify({
          driverName: assignDriverName.trim(),
          driverPhone: assignDriverPhone.trim(),
          vehicleNumber: assignVehicleNumber.trim().toUpperCase(),
          originBranchId: verifyingConsignment.originBranchId || user.branchId || branches[0]?.id || '',
          destinationBranchId: assignDestBranchId,
          description: verifiedDescription.trim(),
          parcelCount: verifiedParcelCount,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        setDispatchError(data.error || 'Failed to dispatch waybill.');
      } else {
        setVerifyingConsignment(null);
        await refreshData();
      }
    } catch (err: any) {
      setDispatchError(err.message || 'Network error during dispatch.');
    } finally {
      setDispatching(false);
    }
  };

  const getStatusIndicator = (c: Consignment) => {
    if (c.status === 'customer_registered') {
      return { dot: 'bg-[#FF922E]', text: 'text-[#B85908]', label: 'Pre-Registered' };
    }
    if (c.status === 'dispatched') {
      return { dot: 'bg-[#0F766E]', text: 'text-[#0F766E]', label: 'Dispatched' };
    }
    if (c.status === 'collected') {
      return { dot: 'bg-emerald-600', text: 'text-emerald-700', label: 'Collected' };
    }
    if (c.status === 'partially_collected') {
      return { dot: 'bg-indigo-600', text: 'text-indigo-700', label: 'Partially Collected' };
    }
    if (c.status === 'damaged') {
      return { dot: 'bg-rose-600', text: 'text-rose-700', label: 'Damaged' };
    }
    return { dot: 'bg-slate-500', text: 'text-slate-700', label: c.status.replace('_', ' ') };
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
          {onOpenScanWaybill && (
            <button
              type="button"
              onClick={onOpenScanWaybill}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[42px] bg-[#FF922E] hover:bg-[#EA7C17] text-[#101C36] rounded-xl text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-sm"
            >
              <ScanSearch className="w-4 h-4" />
              <span>Scan Waybill</span>
            </button>
          )}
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
        {/* Quick Arrival Lookup Strip */}
        <form
          onSubmit={handleDirectLookup}
          className="px-5 sm:px-6 py-4 bg-[#EEF4FF] border-b border-[#DCE6FA] space-y-2.5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="flex items-center gap-2 text-xs font-bold text-[#101C36] shrink-0">
              <Truck className="w-4 h-4 text-[#2457D6]" />
              <span>Customer Waybill Arrival Lookup</span>
            </div>
            <div className="flex-1 w-full flex items-center gap-2">
              <input
                type="text"
                value={directCodeLookup}
                onChange={(e) => {
                  setDirectCodeLookup(e.target.value);
                  if (directLookupError) setDirectLookupError(null);
                }}
                placeholder="Enter customer code (e.g. 58321, 5832A1)..."
                className="flex-1 px-3.5 py-2 min-h-[42px] bg-white border border-[#C5D6F5] rounded-xl text-xs font-mono font-bold text-[#101C36] placeholder:text-slate-400 uppercase focus:border-[#2457D6] focus:outline-none focus:ring-3 focus:ring-[#2457D6]/15"
              />
              <button
                type="submit"
                className="px-4 py-2 min-h-[42px] bg-[#101C36] hover:bg-[#1A2D54] text-white text-xs font-bold rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Retrieve &amp; Verify
              </button>
            </div>
          </div>
          {directLookupError && (
            <div className="flex items-center justify-between gap-2 bg-rose-50 border border-rose-200 text-rose-800 px-3.5 py-2 rounded-xl text-xs font-medium">
              <span className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{directLookupError}</span>
              </span>
              <button
                type="button"
                onClick={() => setDirectLookupError(null)}
                className="text-rose-500 hover:text-rose-800 cursor-pointer"
                aria-label="Dismiss lookup error"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </form>

        {/* View Mode Segmented Tabs + Filters */}
        <div className="p-5 sm:p-6 border-b border-[#DCE6FA] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex p-1 bg-[#EEF4FF] rounded-xl border border-[#C5D6F5]">
              <button
                type="button"
                onClick={() => setActiveViewMode('manifest')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap cursor-pointer tabular-nums ${
                  activeViewMode === 'manifest'
                    ? 'bg-[#101C36] text-white shadow-sm'
                    : 'text-slate-600 hover:text-[#101C36]'
                }`}
              >
                All Waybills ({consignments.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveViewMode('pre_registrations')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer tabular-nums ${
                  activeViewMode === 'pre_registrations'
                    ? 'bg-[#FF922E] text-white shadow-sm'
                    : 'text-slate-600 hover:text-[#101C36]'
                }`}
              >
                <Clock className={`w-3.5 h-3.5 ${activeViewMode === 'pre_registrations' ? 'text-white' : 'text-[#FF922E]'}`} />
                <span>Customer Pre-Registrations ({pendingCustomerRegistrations.length})</span>
              </button>
            </div>
          </div>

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
                <option value="customer_registered">Customer Pre-Registered</option>
                <option value="dispatched">Dispatched</option>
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
                  const isPreRegistered = c.status === 'customer_registered';
                  const st = getStatusIndicator(c);
                  const isChecked = selectedIds.includes(c.id);
                  return (
                    <tr
                      key={c.id}
                      onClick={() => onSelectConsignment(c)}
                      className={`hover:bg-[#EEF4FF]/65 cursor-pointer transition-colors ${
                        isPreRegistered ? 'bg-[#FFF9F2]' : isChecked ? 'bg-[#EEF4FF]/80' : ''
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
                      <td className="py-3.5 px-4 font-mono font-bold text-[#2457D6] text-sm whitespace-nowrap">
                        {c.code}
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
                        {isPreRegistered ? (
                          <span className="text-xs text-[#B85908] font-semibold">
                            Awaiting driver
                          </span>
                        ) : (
                          <>
                            <p className="text-[#101C36] font-medium text-xs sm:text-sm">
                              {c.driverName || 'Unassigned'}
                            </p>
                            <p className="font-mono text-xs text-slate-500">
                              {c.vehicleNumber ? `Bus #${c.vehicleNumber}` : 'No vehicle assigned'}
                            </p>
                          </>
                        )}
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
                          {isPreRegistered ? (
                            <button
                              type="button"
                              onClick={() => handleOpenVerifyModal(c)}
                              className="px-3.5 py-1.5 bg-[#FF922E] hover:bg-[#EA7C17] text-white font-bold text-xs rounded-xl transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer shadow-xs"
                            >
                              <Truck className="w-3.5 h-3.5" />
                              <span>Verify &amp; Dispatch</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onSelectConsignment(c)}
                              className="px-3.5 py-1.5 bg-[#EEF4FF] hover:bg-[#2457D6] text-[#2457D6] hover:text-white font-bold text-xs rounded-xl transition-colors whitespace-nowrap cursor-pointer"
                            >
                              Inspect
                            </button>
                          )}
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

      {/* Verify & Dispatch Modal */}
      {verifyingConsignment && (
        <ModalPortal onClose={() => !dispatching && setVerifyingConsignment(null)}>
          <div
            onClick={() => !dispatching && setVerifyingConsignment(null)}
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[100] bg-[#101C36]/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-hidden"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-3xl max-w-xl w-full max-h-[90vh] flex flex-col shadow-2xl border border-[#DCE6FA] overflow-hidden animate-stoq-modal"
            >
              <div className="bg-[#101C36] text-white px-6 py-4 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-white/10 text-[#FF922E] flex items-center justify-center">
                    <Truck className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-bold text-white text-base">
                      Verify Physical Goods &amp; Dispatch
                    </h3>
                    <p className="text-xs text-slate-300">
                      Waybill <span className="font-mono font-bold text-[#FF922E]">{verifyingConsignment.code}</span>
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setVerifyingConsignment(null)}
                  className="p-1.5 text-slate-300 hover:text-white rounded-xl hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-6 space-y-5 overflow-y-auto flex-1 overscroll-contain">
              {dispatchError && (
                <div className="bg-rose-50 border border-rose-200 text-rose-800 p-3 rounded-xl text-xs flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{dispatchError}</span>
                </div>
              )}

              {/* Pre-registration Summary Strip */}
              <div className="p-4 rounded-2xl bg-[#EEF4FF] border border-[#C5D6F5] space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <div>
                    <span className="text-slate-500 font-medium block">Route</span>
                    <span className="font-bold text-[#101C36] text-sm">
                      {verifyingConsignment.fromCity} → {verifyingConsignment.toCity}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-slate-500 font-medium block">Waybill Code</span>
                    <span className="font-mono text-base font-bold text-[#2457D6]">
                      {verifyingConsignment.code}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4 pt-1">
                  <div>
                    <span className="text-slate-500 font-medium">Sender</span>
                    <p className="font-semibold text-[#101C36]">
                      {verifyingConsignment.senderName || 'Walk-in Sender'}
                    </p>
                    <p className="text-slate-500 tabular-nums">
                      {verifyingConsignment.senderPhone || 'No phone'}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500 font-medium">Receiver</span>
                    <p className="font-semibold text-[#101C36]">
                      {verifyingConsignment.receiverName || 'To be collected'}
                    </p>
                    <p className="text-slate-500 tabular-nums">
                      {verifyingConsignment.receiverPhone || 'No phone'}
                    </p>
                  </div>
                </div>

                {verifyingConsignment.photos && verifyingConsignment.photos.length > 0 && (
                  <div className="pt-1">
                    <span className="text-slate-500 font-medium block mb-1.5">Customer Uploaded Photo</span>
                    <img
                      src={verifyingConsignment.photos[0]}
                      alt="Customer good preview"
                      className="w-full max-h-40 object-cover rounded-xl border border-[#C5D6F5]"
                    />
                  </div>
                )}
              </div>

              <form onSubmit={handleDispatchSubmit} className="space-y-5">
                {/* Physical Inspection */}
                <div className="space-y-3">
                  <span className="text-xs font-bold text-[#101C36] block">
                    1. Physical Counter Inspection
                  </span>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Verified Parcel Count *
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={500}
                        required
                        value={verifiedParcelCount}
                        onChange={(e) => setVerifiedParcelCount(Math.max(1, parseInt(e.target.value, 10) || 1))}
                        className="w-full px-3 py-2 min-h-[42px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm font-bold tabular-nums text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Cargo Description
                      </label>
                      <input
                        type="text"
                        value={verifiedDescription}
                        onChange={(e) => setVerifiedDescription(e.target.value)}
                        className="w-full px-3 py-2 min-h-[42px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none"
                      />
                    </div>
                  </div>
                </div>

                {/* Fleet Assignment */}
                <div className="pt-4 border-t border-[#DCE6FA] space-y-3">
                  <span className="text-xs font-bold text-[#101C36] block">
                    2. Logistics &amp; Fleet Assignment
                  </span>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Assigned Driver (Optional)
                      </label>
                      <input
                        type="text"
                        value={assignDriverName}
                        onChange={(e) => setAssignDriverName(e.target.value)}
                        placeholder="Driver full name (optional)"
                        className="w-full px-3.5 py-2 min-h-[42px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs font-medium text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Driver Phone (Optional)
                      </label>
                      <input
                        type="tel"
                        value={assignDriverPhone}
                        onChange={(e) => setAssignDriverPhone(e.target.value)}
                        placeholder="Driver phone number (optional)"
                        className="w-full px-3.5 py-2 min-h-[42px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs font-medium text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Vehicle / Motor Number (Optional)
                      </label>
                      <div className="flex items-stretch gap-2">
                        <input
                          type="text"
                          value={assignVehicleNumber}
                          onChange={(e) => {
                            setAssignVehicleNumber(e.target.value.toUpperCase());
                            if (assignLookupStatus === 'matched') {
                              setAssignDriverName('');
                              setAssignDriverPhone('');
                            }
                            setAssignLookupStatus('idle');
                            setAssignLookupNote(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleConfirmAssignMotor();
                            }
                          }}
                          placeholder="e.g. 049 or KTU-492XA"
                          className="w-full px-3.5 py-2 min-h-[42px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs font-bold font-mono text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none uppercase"
                        />
                        <button
                          type="button"
                          onClick={handleConfirmAssignMotor}
                          disabled={assignLookupStatus === 'checking' || !assignVehicleNumber.trim()}
                          className="px-3 min-h-[42px] bg-[#2457D6] hover:bg-[#1D46B8] text-white text-xs font-bold rounded-xl shrink-0 disabled:opacity-50 cursor-pointer transition-colors"
                        >
                          {assignLookupStatus === 'checking' ? '...' : 'Confirm'}
                        </button>
                      </div>
                      {assignLookupNote && (
                        <p
                          className={`text-[11px] font-semibold mt-1 ${
                            assignLookupStatus === 'matched' ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {assignLookupNote}
                        </p>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Destination Station *
                      </label>
                      <select
                        value={assignDestBranchId}
                        onChange={(e) => setAssignDestBranchId(e.target.value)}
                        className="w-full px-3 py-2 min-h-[42px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs font-semibold text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none"
                      >
                        {branches.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name} [{b.code}]
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 pt-4 border-t border-[#DCE6FA]">
                  <button
                    type="button"
                    onClick={() => setVerifyingConsignment(null)}
                    className="w-1/3 py-2.5 min-h-[42px] bg-[#EEF4FF] hover:bg-[#DCE6FA] border border-[#C5D6F5] text-[#101C36] font-semibold rounded-xl text-xs transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={dispatching}
                    className="w-2/3 py-2.5 min-h-[42px] bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#1D46B8] hover:to-[#16389A] text-white font-semibold rounded-xl text-xs transition-all flex items-center justify-center gap-2 cursor-pointer shadow-sm"
                  >
                    <Truck className="w-4 h-4 text-[#FF922E]" />
                    <span>{dispatching ? 'Dispatching...' : 'Verify Goods & Confirm Dispatch'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
        </ModalPortal>
      )}

      <ExcelExportModal
        isOpen={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
        selectedIds={selectedIds}
        onNavigateToBilling={onNavigateToBilling}
      />
    </div>
  );
};
