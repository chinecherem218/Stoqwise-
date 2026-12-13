import React, { useState, useMemo } from 'react';
import { useAuth } from '../context/AuthContext';
import { useSync } from '../context/SyncContext';
import { Consignment } from '../types';
import {
  Package,
  Search,
  Copy,
  Check,
  Share2,
  ExternalLink,
  CheckCircle2,
  AlertCircle,
  Truck,
  X,
  Eye,
  MessageCircle,
  ScanSearch,
} from 'lucide-react';
import { ModalPortal } from './ModalPortal';
import { hasReceiverPhoneNumber } from '../utils/whatsappUtils';

interface StockkeeperDeskViewProps {
  onSelectConsignment: (consignment: Consignment) => void;
  selectedBranchId: string;
  onOpenCustomerPortal?: () => void;
  onOpenWhatsApp?: (consignment: Consignment) => void;
  onOpenScanWaybill?: () => void;
}

export const StockkeeperDeskView: React.FC<StockkeeperDeskViewProps> = ({
  onSelectConsignment,
  selectedBranchId,
  onOpenCustomerPortal,
  onOpenWhatsApp,
  onOpenScanWaybill,
}) => {
  const { user, company } = useAuth();
  const { consignments, branches, drivers, vehicles, refreshData, lookupDriverByMotor } = useSync();

  // Search & Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'pending' | 'in_storage' | 'dispatched' | 'all'>('pending');
  const [branchFilter, setBranchFilter] = useState<string>(selectedBranchId || 'all');
  const [copiedLink, setCopiedLink] = useState(false);

  // Active Acceptance / Verification Modal
  const [activeConsignment, setActiveConsignment] = useState<Consignment | null>(null);
  const [actualParcelCount, setActualParcelCount] = useState<number>(1);
  const [editDescription, setEditDescription] = useState('');
  const [editSenderName, setEditSenderName] = useState('');
  const [editSenderPhone, setEditSenderPhone] = useState('');
  const [editReceiverName, setEditReceiverName] = useState('');
  const [editReceiverPhone, setEditReceiverPhone] = useState('');
  const [driverName, setDriverName] = useState('');
  const [driverPhone, setDriverPhone] = useState('');
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [driverLookupStatus, setDriverLookupStatus] = useState<'idle' | 'checking' | 'matched' | 'unregistered'>('idle');
  const [driverLookupNote, setDriverLookupNote] = useState<string | null>(null);
  const [storageLocation, setStorageLocation] = useState('Shelf A-1');
  const [originBranchId, setOriginBranchId] = useState('');
  const [destinationBranchId, setDestinationBranchId] = useState('');
  const [isDamaged, setIsDamaged] = useState(false);
  const [damageNotes, setDamageNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Expanded Photo Modal
  const [previewPhoto, setPreviewPhoto] = useState<string | null>(null);

  const companyCode = company?.code || '';
  const customerRegistrationLink = typeof window !== 'undefined'
    ? `${window.location.origin}${companyCode ? `?register=${encodeURIComponent(companyCode)}` : '/portal'}`
    : `https://stoqwise.ai.studio${companyCode ? `?register=${companyCode}` : '/portal'}`;

  const handleCopyLink = () => {
    navigator.clipboard.writeText(customerRegistrationLink);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2500);
  };

  const whatsappShareUrl = `https://api.whatsapp.com/send?text=${encodeURIComponent(
    `Send your parcels with ${company?.name || 'our transport service'}! Register your goods in advance on our official customer portal to receive your instant Waybill Code before arriving at the park:\n${customerRegistrationLink}`
  )}`;

  const handleOpenVerification = (item: Consignment) => {
    setActiveConsignment(item);
    setActualParcelCount(item.parcelCount);
    setEditDescription(item.description || '');
    setEditSenderName(item.senderName || '');
    setEditSenderPhone(item.senderPhone || '');
    setEditReceiverName(item.receiverName || '');
    setEditReceiverPhone(item.receiverPhone || '');
    setDriverName(item.driverName && item.driverName !== 'Pending Depot Verification' ? item.driverName : '');
    setDriverPhone(item.driverPhone || '');
    setVehicleNumber(item.vehicleNumber && item.vehicleNumber !== 'Pending Bus Assignment' ? item.vehicleNumber : '');
    setDriverLookupStatus('idle');
    setDriverLookupNote(null);
    setStorageLocation(item.storageLocation && !item.storageLocation.includes('Pre-registered') ? item.storageLocation : 'Shelf A-1');
    setOriginBranchId(item.originBranchId || item.branchId || branches[0]?.id || '');
    setDestinationBranchId(item.destinationBranchId || (branches.length > 1 ? branches[1].id : branches[0]?.id || ''));
    setIsDamaged(item.isDamaged || false);
    setDamageNotes(item.damageNotes || '');
    setModalError(null);
  };

  const handleConfirmMotorLookup = async () => {
    const clean = vehicleNumber.trim().toUpperCase();
    if (!clean) return;
    setDriverLookupStatus('checking');
    setDriverLookupNote(null);
    const res = await lookupDriverByMotor(clean);
    if (res.matched && res.driver) {
      setDriverName(res.driver.fullName);
      setDriverPhone(res.driver.phoneNumber || '');
      setDriverLookupStatus('matched');
      setDriverLookupNote(`Recognized: ${res.driver.fullName}${res.driver.phoneNumber ? ` (${res.driver.phoneNumber})` : ''}`);
    } else {
      if (driverLookupStatus === 'matched') {
        setDriverName('');
        setDriverPhone('');
      }
      setDriverLookupStatus('unregistered');
      setDriverLookupNote('Unregistered motor number — enter driver name and phone manually.');
    }
  };

  const handleSelectDriver = (dId: string) => {
    if (!dId) return;
    const found = drivers.find((d) => d.id === dId);
    if (found) {
      setDriverName(found.fullName);
      setDriverPhone(found.phoneNumber);
      if (found.motorNumber) {
        setVehicleNumber(found.motorNumber);
      }
      setDriverLookupStatus('matched');
      setDriverLookupNote(`Selected driver: ${found.fullName}`);
    }
  };

  const handleSelectVehicle = async (vId: string) => {
    if (!vId) return;
    const found = vehicles.find((v) => v.id === vId);
    if (found) {
      setVehicleNumber(found.vehicleNumber);
      if (found.driverId) {
        const d = drivers.find((drv) => drv.id === found.driverId);
        if (d) {
          setDriverName(d.fullName);
          setDriverPhone(d.phoneNumber);
          setDriverLookupStatus('matched');
          setDriverLookupNote(`Recognized: ${d.fullName}`);
          return;
        }
      }
      const res = await lookupDriverByMotor(found.vehicleNumber);
      if (res.matched && res.driver) {
        setDriverName(res.driver.fullName);
        setDriverPhone(res.driver.phoneNumber || '');
        setDriverLookupStatus('matched');
        setDriverLookupNote(`Recognized: ${res.driver.fullName}`);
      }
    }
  };

  const handleProcessAcceptance = async (action: 'store' | 'dispatch' | 'update_only') => {
    if (!activeConsignment || !user) return;
    setModalError(null);

    setSaving(true);
    try {
      const res = await fetch(`/api/consignments/${activeConsignment.id}/accept-and-store`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': user.id,
          'x-company-id': user.companyId,
        },
        body: JSON.stringify({
          action,
          actualParcelCount: Math.max(1, Number(actualParcelCount) || 1),
          description: editDescription.trim(),
          senderName: editSenderName.trim(),
          senderPhone: editSenderPhone.trim(),
          receiverName: editReceiverName.trim(),
          receiverPhone: editReceiverPhone.trim(),
          driverName: driverName.trim(),
          driverPhone: driverPhone.trim(),
          vehicleNumber: vehicleNumber.trim(),
          storageLocation: storageLocation.trim(),
          originBranchId,
          destinationBranchId,
          isDamaged,
          damageNotes: damageNotes.trim(),
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        setModalError(data.error || 'Failed to update consignment.');
      } else {
        await refreshData();
        setActiveConsignment(null);
      }
    } catch (e: any) {
      setModalError(e.message || 'Network error while processing registration.');
    } finally {
      setSaving(false);
    }
  };

  const filteredRegistrations = useMemo(() => {
    return consignments.filter((c) => {
      if (branchFilter !== 'all' && c.branchId !== branchFilter && c.originBranchId !== branchFilter) {
        return false;
      }

      if (statusFilter === 'pending' && c.status !== 'customer_registered') return false;
      if (statusFilter === 'in_storage' && c.status !== 'in_storage' && c.status !== 'received' && c.status !== 'partially_collected') return false;
      if (statusFilter === 'dispatched' && c.status !== 'dispatched') return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        return (
          c.code.toLowerCase().includes(q) ||
          (c.receiverName && c.receiverName.toLowerCase().includes(q)) ||
          (c.receiverPhone && c.receiverPhone.includes(q)) ||
          (c.senderName && c.senderName.toLowerCase().includes(q)) ||
          (c.senderPhone && c.senderPhone.includes(q)) ||
          (c.fromCity && c.fromCity.toLowerCase().includes(q)) ||
          (c.toCity && c.toCity.toLowerCase().includes(q)) ||
          (c.description && c.description.toLowerCase().includes(q)) ||
          (c.driverName && c.driverName.toLowerCase().includes(q)) ||
          (c.vehicleNumber && c.vehicleNumber.toLowerCase().includes(q))
        );
      }

      return true;
    });
  }, [consignments, branchFilter, statusFilter, searchQuery]);

  const pendingCount = consignments.filter((c) => c.status === 'customer_registered').length;
  const inStoreCount = consignments.filter((c) => (c.status === 'in_storage' || c.status === 'received' || c.status === 'partially_collected') && c.remainingCount > 0).length;
  const dispatchedCount = consignments.filter((c) => c.status === 'dispatched' && c.remainingCount > 0).length;

  return (
    <div className="space-y-6">
      {/* Deep Navy Architectural Header + Integrated Portal Link Share Panel */}
      <div className="rounded-3xl bg-stoq-navy-mesh text-white p-6 sm:p-7 shadow-lg shadow-[#101C36]/15 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="space-y-1.5 max-w-xl">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#FF922E]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#FF922E]" />
            <span>Storekeeper Desk</span>
            {companyCode && (
              <>
                <span className="text-white/30">/</span>
                <span className="font-mono text-[#9EC0FF]">Code {companyCode}</span>
              </>
            )}
          </div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
            Storekeeper Intake &amp; Waybill Desk
          </h1>
          <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
            Verify pre-registered customer waybills at the counter, inspect physical counts, and assign drivers or storage bays.
          </p>
        </div>

        {/* Portal Share Control */}
        <div className="lg:w-[410px] shrink-0 space-y-2.5 bg-white/10 border border-white/15 rounded-2xl p-4 backdrop-blur-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-white">Customer Pre-Registration Link</span>
            <span className="text-xs text-emerald-300 font-semibold">Public Portal</span>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={customerRegistrationLink}
              className="flex-1 px-3 py-2 min-h-[38px] bg-white border border-[#C5D6F5] rounded-xl text-xs font-mono text-[#101C36] truncate select-all focus:outline-none"
            />
            <button
              type="button"
              onClick={handleCopyLink}
              className="px-3.5 py-2 min-h-[38px] bg-[#2457D6] hover:bg-[#2F66EE] text-white rounded-xl text-xs font-bold transition-colors inline-flex items-center gap-1 shrink-0 cursor-pointer"
            >
              {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedLink ? 'Copied' : 'Copy'}</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <a
              href={whatsappShareUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 py-2 px-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>Share via WhatsApp</span>
            </a>
            {onOpenCustomerPortal && (
              <button
                type="button"
                onClick={onOpenCustomerPortal}
                className="py-2 px-3 bg-white hover:bg-[#EEF4FF] text-[#101C36] rounded-xl text-xs font-bold transition-colors inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5 text-[#2457D6]" />
                <span>Open Portal</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Unified Hairline-Divided Stage Selector */}
      <div className="bg-white rounded-3xl border border-[#DCE6FA] grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#DCE6FA] overflow-hidden shadow-xs">
        <button
          type="button"
          onClick={() => setStatusFilter('pending')}
          className={`p-5 text-left transition-colors cursor-pointer ${
            statusFilter === 'pending' ? 'bg-[#FFF7ED]' : 'hover:bg-[#EEF4FF]/50'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[#B85908] uppercase tracking-wider">
              Awaiting Physical Drop-off
            </span>
            {statusFilter === 'pending' && <span className="w-2.5 h-2.5 rounded-full bg-[#FF922E]" />}
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-[#101C36] tabular-nums">{pendingCount}</span>
            <span className="text-xs text-slate-500">pre-registrations</span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Not yet in physical inventory until verified
          </p>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('in_storage')}
          className={`p-5 text-left transition-colors cursor-pointer ${
            statusFilter === 'in_storage' ? 'bg-[#EEF4FF]' : 'hover:bg-[#EEF4FF]/50'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[#2457D6] uppercase tracking-wider">
              Physically in Storehouse
            </span>
            {statusFilter === 'in_storage' && <span className="w-2.5 h-2.5 rounded-full bg-[#2457D6]" />}
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-[#101C36] tabular-nums">{inStoreCount}</span>
            <span className="text-xs text-slate-500">verified consignments</span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Stored in bay awaiting dispatch or pickup
          </p>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('dispatched')}
          className={`p-5 text-left transition-colors cursor-pointer ${
            statusFilter === 'dispatched' ? 'bg-[#EEF4FF]' : 'hover:bg-[#EEF4FF]/50'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[#0F766E] uppercase tracking-wider">
              Dispatched Parcels
            </span>
            {statusFilter === 'dispatched' && <span className="w-2.5 h-2.5 rounded-full bg-[#0F766E]" />}
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-[#101C36] tabular-nums">{dispatchedCount}</span>
            <span className="text-xs font-semibold text-[#0F766E]">Dispatched</span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Assigned to carrier driver &amp; vehicle
          </p>
        </button>
      </div>

      {/* Unified Search & Filter Toolbar */}
      <div className="bg-white p-4 sm:p-5 rounded-2xl border border-[#DCE6FA] flex flex-col lg:flex-row lg:items-center justify-between gap-3 shadow-2xs">
        <div className="flex flex-1 items-center gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#2457D6] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search waybill code, customer name, phone, or route..."
              className="w-full pl-10 pr-4 py-2.5 min-h-[44px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-3 focus:ring-[#2457D6]/15"
            />
          </div>
          {onOpenScanWaybill && (
            <button
              type="button"
              onClick={onOpenScanWaybill}
              className="inline-flex items-center gap-1.5 px-4 min-h-[44px] bg-[#101C36] hover:bg-[#1D46B8] text-white rounded-xl text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ScanSearch className="w-4 h-4 text-[#FF922E]" />
              <span>Scan Waybill</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-1 bg-[#EEF4FF] rounded-xl border border-[#C5D6F5] overflow-x-auto max-w-full">
            <button
              type="button"
              onClick={() => setStatusFilter('pending')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors cursor-pointer tabular-nums ${
                statusFilter === 'pending'
                  ? 'bg-[#FF922E] text-white shadow-xs'
                  : 'text-slate-600 hover:text-[#101C36]'
              }`}
            >
              Pending Intake ({pendingCount})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('in_storage')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors cursor-pointer tabular-nums ${
                statusFilter === 'in_storage'
                  ? 'bg-[#2457D6] text-white shadow-xs'
                  : 'text-slate-600 hover:text-[#101C36]'
              }`}
            >
              In Storehouse ({inStoreCount})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('dispatched')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors cursor-pointer tabular-nums ${
                statusFilter === 'dispatched'
                  ? 'bg-[#0F766E] text-white shadow-xs'
                  : 'text-slate-600 hover:text-[#101C36]'
              }`}
            >
              Dispatched ({dispatchedCount})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors cursor-pointer ${
                statusFilter === 'all'
                  ? 'bg-[#101C36] text-white shadow-xs'
                  : 'text-slate-600 hover:text-[#101C36]'
              }`}
            >
              All
            </button>
          </div>

          {branches.length > 0 && (
            <select
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value)}
              className="px-3 py-2 min-h-[42px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs font-semibold text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none"
            >
              <option value="all">All Terminals ({branches.length})</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} [{b.code}]
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Registrations Grid */}
      {filteredRegistrations.length === 0 ? (
        <div className="bg-white rounded-3xl border border-[#DCE6FA] p-12 text-center text-slate-500 space-y-2.5">
          <Package className="w-10 h-10 mx-auto text-[#C5D6F5]" />
          <h3 className="text-sm font-bold text-[#101C36]">No Registrations Found</h3>
          <p className="text-xs text-slate-500 max-w-sm mx-auto">
            {searchQuery
              ? `No customer waybills match "${searchQuery}".`
              : statusFilter === 'pending'
              ? 'No customer registrations are waiting for counter acceptance.'
              : 'No consignment records found under this filter.'}
          </p>
          {statusFilter !== 'all' && (
            <button
              onClick={() => setStatusFilter('all')}
              className="text-xs text-[#2457D6] hover:underline font-bold cursor-pointer"
            >
              View all registrations
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredRegistrations.map((item) => {
            const isPendingIntake = item.status === 'customer_registered';
            const isDispatched = item.status === 'dispatched';

            return (
              <div
                key={item.id}
                className="bg-white rounded-2xl border border-[#DCE6FA] p-5 flex flex-col justify-between gap-4 hover:border-[#2457D6]/40 hover:shadow-md transition-all"
              >
                <div className="space-y-3.5">
                  {/* Waybill Code & Status Row */}
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="font-mono text-xl font-bold text-[#2457D6] tracking-wide block">
                        {item.code}
                      </span>
                      <span className="text-xs text-slate-500">
                        {item.parcelCount === 1 ? 'Single parcel' : `${item.parcelCount} parcels`}
                      </span>
                    </div>

                    <span
                      className={`inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1 rounded-lg border ${
                        isPendingIntake
                          ? 'bg-[#FFF7ED] text-[#B85908] border-[#FDBA74]'
                          : isDispatched
                          ? 'bg-teal-50 text-[#0F766E] border-teal-200'
                          : 'bg-[#EEF4FF] text-[#2457D6] border-[#C5D6F5]'
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full ${
                          isPendingIntake
                            ? 'bg-[#FF922E]'
                            : isDispatched
                            ? 'bg-[#0F766E]'
                            : 'bg-[#2457D6]'
                        }`}
                      />
                      <span>
                        {isPendingIntake ? 'Pending Drop-off' : isDispatched ? 'Dispatched' : 'In Store'}
                      </span>
                    </span>
                  </div>

                  {/* Route & Goods Hairline Row */}
                  <div className="pt-3 border-t border-[#EEF4FF] space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Route</span>
                      <span className="font-bold text-[#101C36]">
                        {item.fromCity || 'Origin'} → {item.toCity || 'Destination'}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Declared Goods</span>
                      <p className="font-semibold text-[#101C36] line-clamp-2 mt-0.5">{item.description}</p>
                    </div>
                  </div>

                  {/* Contacts Hairline Row */}
                  <div className="pt-3 border-t border-[#EEF4FF] grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <span className="text-slate-500 block">Sender</span>
                      <span className="font-semibold text-[#101C36] truncate block mt-0.5">
                        {item.senderName || 'Not specified'}
                      </span>
                      {item.senderPhone && (
                        <span className="text-slate-500 tabular-nums">{item.senderPhone}</span>
                      )}
                    </div>

                    <div>
                      <span className="text-slate-500 block">Receiver</span>
                      <span className="font-semibold text-[#101C36] truncate block mt-0.5">
                        {item.receiverName || 'Not specified'}
                      </span>
                      {item.receiverPhone && (
                        <span className="text-slate-500 tabular-nums">{item.receiverPhone}</span>
                      )}
                    </div>
                  </div>

                  {/* Vehicle & Driver if assigned */}
                  {item.vehicleNumber && item.vehicleNumber !== 'Pending Bus Assignment' && (
                    <div className="pt-3 border-t border-[#EEF4FF] flex items-center justify-between text-xs">
                      <span className="font-mono font-bold text-[#2457D6]">{item.vehicleNumber}</span>
                      <span className="text-slate-600 font-medium">{item.driverName}</span>
                    </div>
                  )}

                  {/* Parcel Photo */}
                  {item.photos && item.photos.length > 0 && (
                    <div
                      onClick={() => setPreviewPhoto(item.photos[0])}
                      className="relative group rounded-xl overflow-hidden border border-[#DCE6FA] h-24 w-full cursor-pointer"
                    >
                      <img src={item.photos[0]} alt="Parcel" className="w-full h-full object-cover" />
                      <div className="absolute inset-0 bg-[#101C36]/45 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity text-white text-xs font-semibold gap-1">
                        <Eye className="w-4 h-4" />
                        <span>View Photo</span>
                      </div>
                    </div>
                  )}
                </div>

                {/* Bottom Actions */}
                <div className="pt-3 border-t border-[#DCE6FA] flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleOpenVerification(item)}
                    className={`flex-1 py-2.5 px-3 rounded-xl text-xs font-bold transition-all inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                      isPendingIntake
                        ? 'bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#1D46B8] hover:to-[#16389A] text-white shadow-sm'
                        : 'bg-[#EEF4FF] hover:bg-[#DCE6FA] text-[#101C36] border border-[#C5D6F5]'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{isPendingIntake ? 'Verify Goods & Accept' : 'Edit Transport'}</span>
                  </button>

                  {onOpenWhatsApp && hasReceiverPhoneNumber(item.receiverPhone) && (
                    <button
                      type="button"
                      onClick={() => onOpenWhatsApp(item)}
                      className="p-2.5 border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 rounded-xl text-emerald-700 cursor-pointer transition-colors"
                      title="Message Receiver via WhatsApp"
                      aria-label={`Message receiver for waybill ${item.code} on WhatsApp`}
                    >
                      <MessageCircle className="w-4 h-4" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onSelectConsignment(item)}
                    className="p-2.5 border border-[#C5D6F5] bg-[#EEF4FF] hover:bg-[#DCE6FA] rounded-xl text-[#2457D6] hover:text-[#101C36] cursor-pointer transition-colors"
                    title="View Full Consignment Dossier"
                  >
                    <Eye className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Physical Acceptance, Correction & Transportation Modal */}
      {activeConsignment && (
        <ModalPortal onClose={() => !saving && setActiveConsignment(null)}>
          <div
            onClick={() => !saving && setActiveConsignment(null)}
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[100] overflow-hidden bg-[#101C36]/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-3xl shadow-2xl max-w-2xl w-full overflow-hidden border border-[#DCE6FA] max-h-[90vh] flex flex-col animate-stoq-modal"
            >
            <div className="bg-[#101C36] text-white px-6 py-4 flex items-center justify-between">
              <div>
                <h3 className="text-base sm:text-lg font-bold text-white flex items-center gap-2.5">
                  <span>Counter Intake Verification</span>
                  <span className="font-mono text-sm text-[#FF922E] bg-white/10 px-2.5 py-0.5 rounded-lg">
                    {activeConsignment.code}
                  </span>
                </h3>
                <p className="text-xs text-slate-300 mt-0.5">
                  Route: {activeConsignment.fromCity} → {activeConsignment.toCity}
                </p>
              </div>

              <button
                type="button"
                onClick={() => setActiveConsignment(null)}
                className="p-1.5 text-slate-300 hover:text-white rounded-xl hover:bg-white/10 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-6 overflow-y-auto flex-1 text-[#101C36]">
              {modalError && (
                <div className="bg-rose-50 border border-rose-200 text-rose-800 p-3 rounded-xl text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{modalError}</span>
                </div>
              )}

              {activeConsignment.photos && activeConsignment.photos.length > 0 && (
                <div className="p-3.5 rounded-2xl bg-[#EEF4FF] border border-[#C5D6F5] flex items-center gap-4">
                  <img
                    src={activeConsignment.photos[0]}
                    alt="Customer goods"
                    className="w-16 h-16 object-cover rounded-xl border border-[#C5D6F5] shrink-0"
                  />
                  <div>
                    <span className="text-xs font-bold text-[#101C36] block">Customer-Provided Photograph</span>
                    <span className="text-xs text-slate-600">
                      Verify the physical package at the counter against this photo.
                    </span>
                  </div>
                </div>
              )}

              {/* Section 1 */}
              <div className="space-y-3.5">
                <span className="text-xs font-bold text-[#2457D6] uppercase tracking-wider block">
                  1. Physical Package Check &amp; Corrections
                </span>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">
                      Actual Quantity *
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={500}
                      required
                      value={actualParcelCount}
                      onChange={(e) => setActualParcelCount(Math.max(1, parseInt(e.target.value, 10) || 1))}
                      className="w-full px-3 py-2 min-h-[42px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm font-bold tabular-nums text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">
                      Description of Goods *
                    </label>
                    <input
                      type="text"
                      required
                      value={editDescription}
                      onChange={(e) => setEditDescription(e.target.value)}
                      placeholder="e.g. 3 cartons of motor spare parts"
                      className="w-full px-3.5 py-2 min-h-[42px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">
                      Sender's Name (Optional)
                    </label>
                    <input
                      type="text"
                      value={editSenderName}
                      onChange={(e) => setEditSenderName(e.target.value)}
                      placeholder="Sender full name"
                      className="w-full px-3.5 py-2 min-h-[40px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">
                      Sender's Phone (Optional)
                    </label>
                    <input
                      type="tel"
                      value={editSenderPhone}
                      onChange={(e) => setEditSenderPhone(e.target.value)}
                      placeholder="e.g. 08031234567"
                      className="w-full px-3.5 py-2 min-h-[40px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">
                      Receiver's Name (Optional)
                    </label>
                    <input
                      type="text"
                      value={editReceiverName}
                      onChange={(e) => setEditReceiverName(e.target.value)}
                      placeholder="Receiver full name"
                      className="w-full px-3.5 py-2 min-h-[40px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">
                      Receiver's Phone (Optional)
                    </label>
                    <input
                      type="tel"
                      value={editReceiverPhone}
                      onChange={(e) => setEditReceiverPhone(e.target.value)}
                      placeholder="e.g. 08061234567"
                      className="w-full px-3.5 py-2 min-h-[40px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Section 2 */}
              <div className="pt-5 border-t border-[#DCE6FA] space-y-3.5">
                <span className="text-xs font-bold text-[#2457D6] uppercase tracking-wider block">
                  2. Transportation &amp; Custody Details
                </span>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">
                      Driver&apos;s Full Name (Optional)
                    </label>
                    {drivers.length > 0 && (
                      <select
                        onChange={(e) => handleSelectDriver(e.target.value)}
                        className="w-full mb-1.5 px-3 py-1.5 bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs font-medium text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none"
                      >
                        <option value="">Select Existing Driver...</option>
                        {drivers.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.fullName} ({d.phoneNumber})
                          </option>
                        ))}
                      </select>
                    )}
                    <input
                      type="text"
                      value={driverName}
                      onChange={(e) => setDriverName(e.target.value)}
                      placeholder="Driver full name (optional)"
                      className="w-full px-3.5 py-2 min-h-[40px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs font-semibold text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">
                      Driver&apos;s Phone Number (Optional)
                    </label>
                    <input
                      type="tel"
                      value={driverPhone}
                      onChange={(e) => setDriverPhone(e.target.value)}
                      placeholder="Driver phone number (optional)"
                      className="w-full px-3.5 py-2 min-h-[40px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs text-[#101C36] placeholder:text-slate-500 sm:mt-[30px] focus:bg-white focus:border-[#2457D6] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">
                      Bus / Vehicle Number (Optional)
                    </label>
                    {vehicles.length > 0 && (
                      <select
                        onChange={(e) => handleSelectVehicle(e.target.value)}
                        className="w-full mb-1.5 px-3 py-1.5 bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs font-medium text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none"
                      >
                        <option value="">Select Existing Vehicle...</option>
                        {vehicles.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.vehicleNumber} ({v.vehicleType})
                          </option>
                        ))}
                      </select>
                    )}
                    <div className="flex items-stretch gap-2">
                      <input
                        type="text"
                        value={vehicleNumber}
                        onChange={(e) => {
                          setVehicleNumber(e.target.value.toUpperCase());
                          if (driverLookupStatus === 'matched') {
                            setDriverName('');
                            setDriverPhone('');
                          }
                          setDriverLookupStatus('idle');
                          setDriverLookupNote(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleConfirmMotorLookup();
                          }
                        }}
                        placeholder="e.g. 04-09, KTU-492XA"
                        className="w-full px-3.5 py-2 min-h-[40px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs font-mono font-bold text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none uppercase"
                      />
                      <button
                        type="button"
                        onClick={handleConfirmMotorLookup}
                        disabled={driverLookupStatus === 'checking' || !vehicleNumber.trim()}
                        className="px-3 min-h-[40px] bg-[#2457D6] hover:bg-[#1D46B8] text-white text-xs font-bold rounded-xl shrink-0 disabled:opacity-50 cursor-pointer transition-colors"
                      >
                        {driverLookupStatus === 'checking' ? '...' : 'Confirm'}
                      </button>
                    </div>
                    {driverLookupNote && (
                      <p
                        className={`text-[11px] font-semibold mt-1 ${
                          driverLookupStatus === 'matched' ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {driverLookupNote}
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#101C36] mb-1">
                      Storehouse Shelf / Bay Location
                    </label>
                    <input
                      type="text"
                      value={storageLocation}
                      onChange={(e) => setStorageLocation(e.target.value)}
                      placeholder="e.g. Shelf A-1, Bay 2"
                      className="w-full px-3.5 py-2 min-h-[40px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs text-[#101C36] placeholder:text-slate-500 sm:mt-[30px] focus:bg-white focus:border-[#2457D6] focus:outline-none"
                    />
                  </div>
                </div>

                {branches.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1">
                    <div>
                      <label className="block text-xs font-semibold text-[#101C36] mb-1">
                        Origin Handling Terminal
                      </label>
                      <select
                        value={originBranchId}
                        onChange={(e) => setOriginBranchId(e.target.value)}
                        className="w-full px-3 py-2 min-h-[40px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none"
                      >
                        {branches.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name} [{b.code}]
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[#101C36] mb-1">
                        Destination Terminal Branch
                      </label>
                      <select
                        value={destinationBranchId}
                        onChange={(e) => setDestinationBranchId(e.target.value)}
                        className="w-full px-3 py-2 min-h-[40px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none"
                      >
                        {branches.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name} [{b.code}]
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
              </div>

              {/* Damage Inspection */}
              <div className="pt-5 border-t border-[#DCE6FA]">
                <label className="flex items-center gap-2.5 text-xs font-semibold text-[#101C36] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={isDamaged}
                    onChange={(e) => setIsDamaged(e.target.checked)}
                    className="w-4 h-4 text-rose-600 rounded focus:ring-rose-500 border-slate-400"
                  />
                  <span>Flag package received with pre-existing damage</span>
                </label>
                {isDamaged && (
                  <div className="mt-2.5">
                    <input
                      type="text"
                      value={damageNotes}
                      onChange={(e) => setDamageNotes(e.target.value)}
                      placeholder="Describe torn packaging, broken seal, or transit damage note..."
                      className="w-full px-3.5 py-2 min-h-[40px] bg-[#EEF4FF] border border-rose-300 text-[#101C36] placeholder:text-slate-500 rounded-xl text-xs focus:bg-white focus:border-rose-600 focus:outline-none"
                    />
                  </div>
                )}
              </div>
            </div>

            {/* Modal Footer */}
            <div className="bg-[#EEF4FF] px-6 py-4 border-t border-[#DCE6FA] flex flex-col sm:flex-row items-center justify-between gap-2.5">
              <button
                type="button"
                onClick={() => handleProcessAcceptance('update_only')}
                disabled={saving}
                className="w-full sm:w-auto px-4 py-2.5 min-h-[40px] bg-white border border-[#C5D6F5] hover:bg-[#DCE6FA] text-[#101C36] font-semibold rounded-xl text-xs transition-colors cursor-pointer"
              >
                Save Corrections Only
              </button>

              <div className="flex items-center gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => handleProcessAcceptance('store')}
                  disabled={saving}
                  className="flex-1 sm:flex-none px-4 py-2.5 min-h-[40px] bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#1D46B8] hover:to-[#16389A] text-white font-semibold rounded-xl text-xs transition-all disabled:opacity-50 inline-flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{saving ? 'Processing...' : 'Accept & Put In Store'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleProcessAcceptance('dispatch')}
                  disabled={saving}
                  className="flex-1 sm:flex-none px-4 py-2.5 min-h-[40px] bg-[#101C36] hover:bg-[#1A2D54] text-white font-semibold rounded-xl text-xs transition-colors disabled:opacity-50 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Truck className="w-4 h-4 text-[#FF922E]" />
                  <span>{saving ? 'Processing...' : 'Accept & Dispatch Now'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
        </ModalPortal>
      )}

      {/* Full-Size Photo Modal */}
      {previewPhoto && (
        <ModalPortal onClose={() => setPreviewPhoto(null)}>
          <div
            onClick={() => setPreviewPhoto(null)}
            className="fixed inset-0 z-[110] bg-[#101C36]/85 backdrop-blur-xs flex items-center justify-center p-4 cursor-pointer"
          >
            <div className="relative max-w-2xl max-h-[90vh] overflow-hidden rounded-2xl bg-black animate-stoq-modal">
              <img src={previewPhoto} alt="Full preview" className="w-full h-auto object-contain max-h-[85vh]" />
              <button
                onClick={() => setPreviewPhoto(null)}
                className="absolute top-3 right-3 p-2 bg-black/70 text-white rounded-full hover:bg-black cursor-pointer"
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
