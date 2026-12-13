import React, { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../context/AuthContext';
import { useSync } from '../context/SyncContext';
import { Consignment, SimpleDailyAccountingSummary } from '../types';
import {
  Package,
  Layers,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  Globe,
  RefreshCw,
  Search,
  Trash2,
  X,
  ShieldAlert,
  Info,
  Plus,
  Building2,
  TrendingUp,
  Banknote,
  PackageCheck,
  Warehouse,
  ScanSearch,
} from 'lucide-react';
import { ModalPortal } from './ModalPortal';

interface DashboardViewProps {
  onOpenRegister: () => void;
  onOpenScanWaybill?: () => void;
  onSelectConsignment: (consignment: Consignment) => void;
  onNavigateToTab: (tab: any) => void;
  selectedBranchId: string;
}

type StatType =
  | 'intake_today'
  | 'goods_in_storage'
  | 'consignments'
  | 'incomplete_records'
  | 'total_collected'
  | 'parcels_today';

const renderStatusIndicator = (status: string) => {
  const dotColor =
    status === 'collected'
      ? 'bg-emerald-500'
      : status === 'partially_collected'
      ? 'bg-[#FF922E]'
      : status === 'damaged'
      ? 'bg-rose-500'
      : 'bg-[#2457D6]';

  const textColor =
    status === 'collected'
      ? 'text-emerald-800'
      : status === 'partially_collected'
      ? 'text-[#B85908]'
      : status === 'damaged'
      ? 'text-rose-700'
      : 'text-[#101C36]';

  return (
    <span className={`inline-flex items-center gap-2 text-xs font-semibold capitalize ${textColor}`}>
      <span className={`w-2 h-2 rounded-full shrink-0 ${dotColor}`} />
      <span>{status.replace(/_/g, ' ')}</span>
    </span>
  );
};

export const DashboardView: React.FC<DashboardViewProps> = ({
  onOpenRegister,
  onOpenScanWaybill,
  onSelectConsignment,
  onNavigateToTab,
  selectedBranchId,
}) => {
  const { user, company } = useAuth();
  const { consignments, branches, refreshData, deleteConsignment } = useSync();
  const [stats, setStats] = useState<any>(null);
  const [todayAccounting, setTodayAccounting] = useState<SimpleDailyAccountingSummary | null>(null);
  const [loadingStats, setLoadingStats] = useState(false);

  // Drilldown Modal State
  const [activeStatModal, setActiveStatModal] = useState<StatType | null>(null);
  const [modalSearch, setModalSearch] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteConsignment, setConfirmDeleteConsignment] = useState<Consignment | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [hoveredDayIdx, setHoveredDayIdx] = useState<number | null>(null);

  useEffect(() => {
    if (toastMessage) {
      const timer = setTimeout(() => setToastMessage(null), 4000);
      return () => clearTimeout(timer);
    }
  }, [toastMessage]);

  useEffect(() => {
    async function fetchStats() {
      if (!user) return;
      try {
        setLoadingStats(true);
        const branchParam =
          selectedBranchId && selectedBranchId !== 'all' ? `?branchId=${selectedBranchId}` : '';
        const todayDate = new Date().toISOString().split('T')[0];
        const summaryParams = new URLSearchParams({ date: todayDate });
        if (selectedBranchId) summaryParams.set('branchId', selectedBranchId);

        const headers = {
          'x-user-id': user.id,
          'x-company-id': user.companyId,
        };

        const [statsRes, summaryRes] = await Promise.all([
          fetch(`/api/statistics${branchParam}`, { headers }),
          fetch(`/api/reports/daily-summary?${summaryParams.toString()}`, { headers }),
        ]);
        if (statsRes.ok) {
          const data = await statsRes.json();
          setStats(data.statistics);
        }
        if (summaryRes.ok) {
          const summaryData = await summaryRes.json();
          if (summaryData.accounting) {
            setTodayAccounting(summaryData.accounting);
          }
        }
      } catch (err) {
        console.warn('Could not fetch remote statistics, falling back to local computation:', err);
      } finally {
        setLoadingStats(false);
      }
    }

    fetchStats();
  }, [user, selectedBranchId, consignments]);

  const filteredConsignments = useMemo(() => {
    return selectedBranchId && selectedBranchId !== 'all'
      ? consignments.filter((c) => c.branchId === selectedBranchId)
      : consignments;
  }, [consignments, selectedBranchId]);

  const todayStr = useMemo(() => new Date().toISOString().split('T')[0], []);

  const statRecords = useMemo(() => {
    const intakeTodayRecords = filteredConsignments.filter(
      (c) => c.receivedAt?.startsWith(todayStr) && c.status !== 'customer_registered'
    );
    const goodsInStorageRecords = filteredConsignments.filter(
      (c) => c.remainingCount > 0 && c.status !== 'customer_registered'
    );
    const allConsignmentsRecords = filteredConsignments;
    const incompleteRecords = filteredConsignments.filter(
      (c) => !c.storageLocation || !c.receiverPhone
    );
    const totalCollectedRecords = filteredConsignments.filter((c) => c.collectedCount > 0);
    const parcelsTodayRecords = intakeTodayRecords;

    return {
      intake_today: intakeTodayRecords,
      goods_in_storage: goodsInStorageRecords,
      consignments: allConsignmentsRecords,
      incomplete_records: incompleteRecords,
      total_collected: totalCollectedRecords,
      parcels_today: parcelsTodayRecords,
    };
  }, [filteredConsignments, todayStr]);

  const pendingCustomerRegistrations = useMemo(() => {
    return filteredConsignments.filter((c) => c.status === 'customer_registered');
  }, [filteredConsignments]);

  const parcelsReceivedToday = useMemo(() => {
    return statRecords.intake_today.reduce((sum, c) => sum + c.parcelCount, 0);
  }, [statRecords.intake_today]);

  const totalInStorage = useMemo(() => {
    return statRecords.goods_in_storage.reduce((sum, c) => sum + c.remainingCount, 0);
  }, [statRecords.goods_in_storage]);

  const totalCollected = useMemo(() => {
    return statRecords.total_collected.reduce((sum, c) => sum + c.collectedCount, 0);
  }, [statRecords.total_collected]);

  const damagedCount = useMemo(() => {
    return filteredConsignments.filter((c) => c.isDamaged).length;
  }, [filteredConsignments]);

  const displayStats = stats || {
    consignmentsReceivedToday: statRecords.intake_today.length,
    parcelsReceivedToday,
    totalParcelsInStorage: totalInStorage,
    totalParcelsCollected: totalCollected,
    totalConsignmentsCount: statRecords.consignments.length,
    incompleteRecordsCount: statRecords.incomplete_records.length,
    damagedParcelsCount: damagedCount,
    branchStats: branches.map((b) => {
      const bItems = consignments.filter((c) => c.branchId === b.id);
      return {
        branchId: b.id,
        branchName: b.name,
        code: b.code,
        totalConsignments: bItems.length,
        parcelsInStorage: bItems.reduce((s, c) => s + c.remainingCount, 0),
        parcelsCollected: bItems.reduce((s, c) => s + c.collectedCount, 0),
        damagedCount: bItems.filter((c) => c.isDamaged).length,
      };
    }),
  };

  // Live 7-day intake vs collected series derived from actual database records
  const sevenDaySeries = useMemo(() => {
    const days: Array<{ key: string; label: string; intake: number; collected: number }> = [];
    const base = new Date();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(base);
      d.setDate(base.getDate() - i);
      const key = d.toISOString().split('T')[0];
      const label = i === 0 ? 'Today' : d.toLocaleDateString('en-US', { weekday: 'short' });
      const dayItems = filteredConsignments.filter(
        (c) => c.receivedAt?.startsWith(key) && c.status !== 'customer_registered'
      );
      days.push({
        key,
        label,
        intake: dayItems.reduce((s, c) => s + c.parcelCount, 0),
        collected: dayItems.reduce((s, c) => s + c.collectedCount, 0),
      });
    }
    return days;
  }, [filteredConsignments]);

  const chartMax = useMemo(() => {
    const maxVal = Math.max(
      1,
      ...sevenDaySeries.map((d) => Math.max(d.intake, d.collected))
    );
    return maxVal;
  }, [sevenDaySeries]);

  // Clearance ring percentage computed from live collected vs total parcels in custody+released
  const clearanceRate = useMemo(() => {
    const totalHandled =
      Number(displayStats.totalParcelsInStorage || 0) +
      Number(displayStats.totalParcelsCollected || 0);
    if (totalHandled <= 0) return 100;
    return Math.round((Number(displayStats.totalParcelsCollected || 0) / totalHandled) * 100);
  }, [displayStats.totalParcelsInStorage, displayStats.totalParcelsCollected]);

  const activeRecords = useMemo(() => {
    if (!activeStatModal) return [];
    let list = statRecords[activeStatModal] || [];
    if (modalSearch.trim()) {
      const q = modalSearch.toLowerCase().trim();
      list = list.filter(
        (c) =>
          c.code.toLowerCase().includes(q) ||
          (c.driverName && c.driverName.toLowerCase().includes(q)) ||
          (c.vehicleNumber && c.vehicleNumber.toLowerCase().includes(q)) ||
          (c.senderName && c.senderName.toLowerCase().includes(q)) ||
          (c.receiverName && c.receiverName.toLowerCase().includes(q)) ||
          (c.storageLocation && c.storageLocation.toLowerCase().includes(q)) ||
          (c.receiverPhone && c.receiverPhone.includes(q))
      );
    }
    return list;
  }, [activeStatModal, statRecords, modalSearch]);

  const activeStatMeta = useMemo(() => {
    switch (activeStatModal) {
      case 'intake_today':
        return {
          title: 'Intake Today',
          subtitle: 'Consignment shipments received and processed into the hub today',
          countLabel: `${statRecords.intake_today.length} Consignments (${parcelsReceivedToday} Parcels)`,
        };
      case 'goods_in_storage':
        return {
          title: 'Goods in Storage',
          subtitle: 'Active freight parcels stored across warehouse shelves awaiting collection',
          countLabel: `${totalInStorage} Parcels in Store (${statRecords.goods_in_storage.length} Consignments)`,
        };
      case 'consignments':
        return {
          title: 'Consignments',
          subtitle: 'Master registry of all registered consignment records across stations',
          countLabel: `${statRecords.consignments.length} Total Consignments`,
        };
      case 'incomplete_records':
        return {
          title: 'Incomplete Records',
          subtitle: 'Consignments missing storage shelf locations or contact phone numbers',
          countLabel: `${statRecords.incomplete_records.length} Records Need Attention`,
        };
      case 'total_collected':
        return {
          title: 'Total Collected',
          subtitle: 'Shipments where full or partial parcel collections were released',
          countLabel: `${totalCollected} Parcels Collected (${statRecords.total_collected.length} Consignments)`,
        };
      case 'parcels_today':
        return {
          title: 'Parcels Today',
          subtitle: 'Total parcel units delivered into the terminal hub today',
          countLabel: `${parcelsReceivedToday} Units Received Today (${statRecords.parcels_today.length} Consignments)`,
        };
      default:
        return null;
    }
  }, [activeStatModal, statRecords, parcelsReceivedToday, totalInStorage, totalCollected]);

  const handleDeleteConsignment = async (consignment: Consignment) => {
    try {
      setDeleteError(null);
      setDeletingId(consignment.id);
      const res = await deleteConsignment(consignment.id);
      if (res.success) {
        setToastMessage(`Consignment ${consignment.code} has been permanently deleted.`);
        setConfirmDeleteConsignment(null);
      } else {
        setDeleteError(res.error || 'Failed to delete consignment.');
      }
    } catch (err: any) {
      setDeleteError(err.message || 'Error occurred while deleting consignment.');
    } finally {
      setDeletingId(null);
    }
  };

  const recentConsignments = filteredConsignments.slice(0, 8);

  const ringRadius = 42;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference - (clearanceRate / 100) * ringCircumference;

  return (
    <div className="space-y-6 sm:space-y-7">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed top-5 right-5 z-70 bg-[#101C36] text-white text-xs sm:text-sm font-medium px-4 py-3 rounded-xl shadow-xl flex items-center gap-2.5 border border-[#2457D6]/40 animate-stoq-modal">
          <CheckCircle2 className="w-4 h-4 text-[#FF922E] shrink-0" />
          <span>{toastMessage}</span>
          <button
            onClick={() => setToastMessage(null)}
            className="ml-2 text-slate-400 hover:text-white cursor-pointer"
            aria-label="Dismiss notification"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Curved Architectural Deep Navy Hero Banner */}
      <section className="relative rounded-3xl bg-stoq-navy-mesh text-white p-6 sm:p-8 overflow-hidden shadow-lg shadow-[#101C36]/15">
        <svg
          aria-hidden="true"
          className="absolute right-0 bottom-0 h-full w-80 text-[#2457D6]/20 pointer-events-none"
          viewBox="0 0 320 180"
          fill="none"
        >
          <path
            d="M40 180 C110 110, 210 130, 320 20 L320 180 Z"
            fill="currentColor"
            fillOpacity="0.3"
          />
          <circle cx="265" cy="48" r="70" stroke="#FF922E" strokeOpacity="0.3" strokeWidth="1.5" strokeDasharray="5 5" />
        </svg>

        <div className="relative z-10 flex flex-col md:flex-row md:items-end justify-between gap-5">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[#9EC0FF] mb-2">
              <span className="w-2 h-2 rounded-full bg-[#FF922E]" />
              <Building2 className="w-3.5 h-3.5 text-[#9EC0FF]" />
              <span>{company?.name || 'Operations Hub'}</span>
              {company?.code && (
                <>
                  <span className="text-white/30">·</span>
                  <span className="font-mono font-bold text-white">{company.code}</span>
                </>
              )}
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight leading-tight">
              Welcome back, {user?.fullName}
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 mt-1.5 max-w-xl">
              Live terminal intake, bay storage custody, and branch clearance overview.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {user?.permissions.canRegister && (
              <button
                onClick={onOpenRegister}
                className="inline-flex items-center gap-2 bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#2F66EE] hover:to-[#2457D6] text-white px-4 sm:px-5 h-11 rounded-xl font-semibold text-sm transition-all shadow-md shadow-[#2457D6]/30 whitespace-nowrap cursor-pointer"
              >
                <span className="w-5 h-5 rounded-md bg-[#FF922E] text-white inline-flex items-center justify-center">
                  <Plus className="w-3.5 h-3.5" />
                </span>
                <span>Intake Parcel</span>
              </button>
            )}

            {onOpenScanWaybill && (
              <button
                type="button"
                onClick={onOpenScanWaybill}
                className="inline-flex items-center gap-2 bg-white hover:bg-[#EEF4FF] text-[#101C36] px-4 h-11 rounded-xl font-bold text-sm transition-colors whitespace-nowrap cursor-pointer shadow-sm"
              >
                <ScanSearch className="w-4 h-4 text-[#2457D6]" />
                <span>Scan Waybill</span>
              </button>
            )}

            <button
              onClick={() => onNavigateToTab('world_search')}
              className="inline-flex items-center gap-2 bg-white/10 hover:bg-white/20 border border-white/20 text-white px-4 h-11 rounded-xl font-semibold text-sm transition-colors whitespace-nowrap cursor-pointer backdrop-blur-xs"
            >
              <Globe className="w-4 h-4 text-[#9EC0FF]" />
              <span>World Search</span>
            </button>

            <button
              onClick={refreshData}
              className="inline-flex items-center justify-center w-11 h-11 bg-white/10 hover:bg-white/20 border border-white/20 rounded-xl text-white transition-colors cursor-pointer"
              title="Refresh metrics"
              aria-label="Refresh metrics"
            >
              <RefreshCw className={`w-4 h-4 ${loadingStats ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </section>

      {/* Pending Customer Pre-Registrations Notice */}
      {pendingCustomerRegistrations.length > 0 && (
        <div className="bg-white border border-[#FDBA74] border-l-4 border-l-[#FF922E] rounded-2xl px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
          <div className="flex items-start sm:items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-[#FFF4E8] text-[#EA7C17] flex items-center justify-center shrink-0">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <p className="text-sm font-bold text-[#101C36]">
                {pendingCustomerRegistrations.length} customer pre-registration
                {pendingCustomerRegistrations.length > 1 ? 's' : ''} awaiting physical drop-off
                <span className="font-normal text-slate-500"> · Not yet in custody</span>
              </p>
              <p className="text-xs text-slate-600 mt-0.5">
                Inspect goods at the counter, assign carrier &amp; vehicle, and confirm acceptance at the Storekeeper Desk.
              </p>
            </div>
          </div>
          <button
            onClick={() => onNavigateToTab('stockkeeper_desk')}
            className="inline-flex items-center justify-center gap-1.5 bg-[#FF922E] hover:bg-[#EA7C17] text-white font-semibold text-xs px-4 h-10 rounded-xl transition-colors shrink-0 whitespace-nowrap cursor-pointer shadow-xs"
          >
            <span>Open Storekeeper Desk</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Asymmetric 12-Column Creative Analytics Canvas */}
      <section aria-label="Operational Statistics">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3.5">
          <div className="flex items-baseline gap-2.5">
            <h2 className="text-base font-bold text-[#101C36]">Operational Overview</h2>
            <span className="text-xs text-slate-500">Click any figure or row to inspect underlying records</span>
          </div>
          {damagedCount > 0 && (
            <button
              onClick={() => onNavigateToTab('damaged')}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-700 hover:text-rose-800 hover:underline cursor-pointer"
            >
              <AlertTriangle className="w-3.5 h-3.5 text-[#FF922E]" />
              <span>{damagedCount} damaged parcel{damagedCount === 1 ? '' : 's'} flagged</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          {/* Left 7 Columns: Primary Custody & Clearance Totals + Live 7-Day SVG Throughput Chart */}
          <div className="lg:col-span-7 bg-white border border-[#DCE6FA] rounded-3xl overflow-hidden shadow-xs flex flex-col justify-between">
            {/* Soft Blue Focal Totals Strip */}
            <div className="bg-[#EEF4FF] border-b border-[#DCE6FA] grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-[#C5D6F5]">
              <button
                type="button"
                onClick={() => {
                  setActiveStatModal('goods_in_storage');
                  setModalSearch('');
                }}
                className="text-left p-5 sm:p-6 hover:bg-[#E2ECFF] transition-colors cursor-pointer group focus:outline-none"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-[#2457D6]">
                    Goods in Storage
                  </span>
                  <ArrowRight className="w-4 h-4 text-[#2457D6] opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 transition-all" />
                </div>
                <p className="text-3xl sm:text-4xl font-bold text-[#101C36] tabular-nums mt-2 leading-none">
                  {displayStats.totalParcelsInStorage}
                </p>
                <p className="text-xs text-slate-600 mt-2">Active parcel units awaiting pickup</p>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveStatModal('total_collected');
                  setModalSearch('');
                }}
                className="text-left p-5 sm:p-6 hover:bg-[#E2ECFF] transition-colors cursor-pointer group focus:outline-none"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                    Total Collected
                  </span>
                  <ArrowRight className="w-4 h-4 text-emerald-700 opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 transition-all" />
                </div>
                <p className="text-3xl sm:text-4xl font-bold text-[#101C36] tabular-nums mt-2 leading-none">
                  {displayStats.totalParcelsCollected}
                </p>
                <p className="text-xs text-slate-600 mt-2">Verified parcel releases completed</p>
              </button>
            </div>

            {/* Live 7-Day Throughput SVG Chart */}
            <div className="p-5 sm:p-6 flex-1 flex flex-col justify-between">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <div className="flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-[#2457D6]" />
                  <h3 className="text-sm font-bold text-[#101C36]">7-Day Parcel Intake vs. Release</h3>
                </div>
                <div className="flex items-center gap-4 text-[11px] font-semibold text-slate-600">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#2457D6]" />
                    <span>Intake</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#FF922E]" />
                    <span>Collected</span>
                  </span>
                </div>
              </div>

              <div className="relative pt-2">
                <div className="grid grid-cols-7 gap-2 sm:gap-3 items-end h-36 border-b border-[#DCE6FA] pb-2">
                  {sevenDaySeries.map((day, idx) => {
                    const intakePct = day.intake > 0 ? Math.max(10, Math.round((day.intake / chartMax) * 100)) : 4;
                    const collectedPct =
                      day.collected > 0 ? Math.max(10, Math.round((day.collected / chartMax) * 100)) : 4;
                    const isHovered = hoveredDayIdx === idx;

                    return (
                      <div
                        key={day.key}
                        onMouseEnter={() => setHoveredDayIdx(idx)}
                        onMouseLeave={() => setHoveredDayIdx(null)}
                        className="relative flex flex-col items-center justify-end h-full group cursor-default"
                      >
                        {isHovered && (
                          <div className="absolute -top-9 left-1/2 -translate-x-1/2 z-10 bg-[#101C36] text-white text-[10px] font-mono px-2 py-1 rounded-md shadow-md whitespace-nowrap">
                            In {day.intake} · Out {day.collected}
                          </div>
                        )}
                        <div className="w-full flex items-end justify-center gap-1 h-28">
                          <div
                            style={{ height: `${intakePct}%` }}
                            className={`w-2.5 sm:w-3.5 rounded-t-md transition-all duration-300 ${
                              day.intake > 0 ? 'bg-[#2457D6] group-hover:bg-[#1D46B8]' : 'bg-[#DCE6FA]'
                            }`}
                          />
                          <div
                            style={{ height: `${collectedPct}%` }}
                            className={`w-2.5 sm:w-3.5 rounded-t-md transition-all duration-300 ${
                              day.collected > 0 ? 'bg-[#FF922E] group-hover:bg-[#EA7C17]' : 'bg-slate-200/70'
                            }`}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="grid grid-cols-7 gap-2 sm:gap-3 pt-2 text-center">
                  {sevenDaySeries.map((day) => (
                    <span key={day.key} className="text-[11px] font-semibold text-slate-500">
                      {day.label}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Right 5 Columns: Deep Navy Radial Clearance Indicator + Remaining Interactive KPI Rows */}
          <div className="lg:col-span-5 rounded-3xl bg-[#101C36] text-white p-5 sm:p-6 shadow-lg shadow-[#101C36]/15 flex flex-col justify-between relative overflow-hidden">
            <svg
              aria-hidden="true"
              className="absolute -right-12 -top-12 w-48 h-48 text-[#2457D6]/15 pointer-events-none"
              viewBox="0 0 180 180"
              fill="none"
            >
              <circle cx="90" cy="90" r="85" stroke="currentColor" strokeWidth="1.5" />
            </svg>

            {/* Radial Progress + Headline */}
            <div className="relative z-10 flex items-center justify-between gap-4 pb-5 border-b border-white/10">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#FF922E]">
                  Clearance Efficiency
                </span>
                <p className="text-xl font-bold text-white mt-1 tabular-nums">
                  {clearanceRate}% Released
                </p>
                <p className="text-xs text-slate-300 mt-0.5">
                  Of all parcels handled in period
                </p>
              </div>

              <div className="relative w-24 h-24 shrink-0 flex items-center justify-center">
                <svg className="w-24 h-24 -rotate-90" viewBox="0 0 100 100">
                  <circle
                    cx="50"
                    cy="50"
                    r={ringRadius}
                    fill="none"
                    stroke="rgba(255,255,255,0.12)"
                    strokeWidth="9"
                  />
                  <circle
                    cx="50"
                    cy="50"
                    r={ringRadius}
                    fill="none"
                    stroke="#2457D6"
                    strokeWidth="9"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={ringOffset}
                    strokeLinecap="round"
                  />
                  <circle
                    cx="50"
                    cy="50"
                    r={ringRadius}
                    fill="none"
                    stroke="#FF922E"
                    strokeWidth="9"
                    strokeDasharray={`12 ${ringCircumference}`}
                    strokeDashoffset={ringOffset}
                    strokeLinecap="round"
                  />
                </svg>
                <span className="absolute text-sm font-mono font-bold text-white tabular-nums">
                  {clearanceRate}%
                </span>
              </div>
            </div>

            {/* Interactive Hairline-Divided Metric Rows */}
            <div className="relative z-10 divide-y divide-white/10 pt-1">
              <button
                type="button"
                onClick={() => {
                  setActiveStatModal('intake_today');
                  setModalSearch('');
                }}
                className="w-full py-3.5 flex items-center justify-between text-left hover:bg-white/5 px-2 -mx-2 rounded-xl transition-colors cursor-pointer group"
              >
                <div>
                  <span className="text-xs font-semibold text-white block">Intake Today</span>
                  <span className="text-[11px] text-slate-400">Consignments received today</span>
                </div>
                <div className="flex items-center gap-2.5">
                  <span className="text-xl font-bold tabular-nums text-white">
                    {displayStats.consignmentsReceivedToday}
                  </span>
                  <ArrowRight className="w-4 h-4 text-[#9EC0FF] group-hover:translate-x-0.5 transition-transform" />
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveStatModal('parcels_today');
                  setModalSearch('');
                }}
                className="w-full py-3.5 flex items-center justify-between text-left hover:bg-white/5 px-2 -mx-2 rounded-xl transition-colors cursor-pointer group"
              >
                <div>
                  <span className="text-xs font-semibold text-white block">Parcels Today</span>
                  <span className="text-[11px] text-slate-400">Physical parcel units logged</span>
                </div>
                <div className="flex items-center gap-2.5">
                  <span className="text-xl font-bold tabular-nums text-[#9EC0FF]">
                    {displayStats.parcelsReceivedToday}
                  </span>
                  <ArrowRight className="w-4 h-4 text-[#9EC0FF] group-hover:translate-x-0.5 transition-transform" />
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveStatModal('consignments');
                  setModalSearch('');
                }}
                className="w-full py-3.5 flex items-center justify-between text-left hover:bg-white/5 px-2 -mx-2 rounded-xl transition-colors cursor-pointer group"
              >
                <div>
                  <span className="text-xs font-semibold text-white block">Master Consignments</span>
                  <span className="text-[11px] text-slate-400">Total records in register</span>
                </div>
                <div className="flex items-center gap-2.5">
                  <span className="text-xl font-bold tabular-nums text-white">
                    {displayStats.totalConsignmentsCount || filteredConsignments.length}
                  </span>
                  <ArrowRight className="w-4 h-4 text-[#9EC0FF] group-hover:translate-x-0.5 transition-transform" />
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveStatModal('incomplete_records');
                  setModalSearch('');
                }}
                className="w-full py-3.5 flex items-center justify-between text-left hover:bg-white/5 px-2 -mx-2 rounded-xl transition-colors cursor-pointer group"
              >
                <div>
                  <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                    <span>Incomplete Records</span>
                    {displayStats.incompleteRecordsCount > 0 && (
                      <span className="w-1.5 h-1.5 rounded-full bg-[#FF922E]" />
                    )}
                  </span>
                  <span className="text-[11px] text-slate-400">Missing bay shelf or contact</span>
                </div>
                <div className="flex items-center gap-2.5">
                  <span
                    className={`text-xl font-bold tabular-nums ${
                      displayStats.incompleteRecordsCount > 0 ? 'text-[#FF922E]' : 'text-emerald-400'
                    }`}
                  >
                    {displayStats.incompleteRecordsCount}
                  </span>
                  <ArrowRight className="w-4 h-4 text-[#FF922E] group-hover:translate-x-0.5 transition-transform" />
                </div>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Today's Simple Daily Accounting (Strictly 3 Figures) */}
      <section aria-label="Today's Simple Daily Accounting" className="bg-white border border-[#DCE6FA] rounded-3xl p-5 shadow-xs space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm sm:text-base font-bold text-[#101C36]">Today&apos;s Simple Daily Accounting</h2>
            <p className="text-xs text-slate-500">
              Collected units, paid charges (waybill &amp; storekeeping), and remaining stock for {todayAccounting?.date || todayStr}.
            </p>
          </div>
          {user?.permissions?.canViewReports && (
            <button
              type="button"
              onClick={() => onNavigateToTab('reports')}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-[#2457D6] hover:text-[#101C36] hover:underline cursor-pointer"
            >
              <span>Open Date Accounting</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          <div className="p-4 rounded-2xl bg-[#EEF4FF] border border-[#C5D6F5]">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#2457D6]">1. Goods Collected</span>
              <PackageCheck className="w-4 h-4 text-[#2457D6]" />
            </div>
            <p className="text-2xl font-bold text-[#101C36] tabular-nums mt-1.5">
              {(todayAccounting?.goodsCollected ?? 0).toLocaleString()}
            </p>
            <p className="text-[11px] text-slate-600 mt-1">
              {todayAccounting?.collectionEventsCount ?? 0} pickup release(s) today
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-800">2. Money Paid</span>
              <Banknote className="w-4 h-4 text-emerald-700" />
            </div>
            <p className="text-2xl font-bold text-emerald-800 tabular-nums mt-1.5">
              ₦{(todayAccounting?.totalMoneyPaidNgn ?? 0).toLocaleString()}
            </p>
            <p className="text-[11px] text-slate-700 tabular-nums mt-1">
              Waybill ₦{(todayAccounting?.waybillPaidNgn ?? 0).toLocaleString()} · Storekeeping ₦{(todayAccounting?.storekeepingPaidNgn ?? 0).toLocaleString()}
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-[#101C36] text-white">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#FF922E]">3. Goods Remaining in Store</span>
              <Warehouse className="w-4 h-4 text-[#FF922E]" />
            </div>
            <p className="text-2xl font-bold text-white tabular-nums mt-1.5">
              {(todayAccounting?.goodsRemainingInStore ?? displayStats.totalParcelsInStorage ?? 0).toLocaleString()}
            </p>
            <p className="text-[11px] text-slate-300 mt-1">
              Active stock across {todayAccounting?.activeStoreConsignmentsCount ?? statRecords.goods_in_storage.length} consignment(s)
            </p>
          </div>
        </div>
      </section>

      {/* Branch Operational Distribution */}
      {displayStats.branchStats && displayStats.branchStats.length > 0 && (
        <section className="bg-white border border-[#DCE6FA] rounded-3xl overflow-hidden shadow-xs">
          <div className="px-6 py-4 bg-[#EEF4FF] border-b border-[#DCE6FA] flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#101C36]">Branch Operational Distribution</h2>
              <p className="text-xs text-slate-600 mt-0.5">
                {branches.length} registered station hub{branches.length === 1 ? '' : 's'}
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-white text-slate-500 text-[11px] uppercase font-bold tracking-wider border-b border-[#DCE6FA]">
                <tr>
                  <th className="py-3.5 px-6">Branch</th>
                  <th className="py-3.5 px-4">Code</th>
                  <th className="py-3.5 px-4 text-right">Consignments</th>
                  <th className="py-3.5 px-4 text-right">Stored</th>
                  <th className="py-3.5 px-4 text-right">Collected</th>
                  <th className="py-3.5 px-6 text-right">Damaged</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF4FF]">
                {displayStats.branchStats.map((b: any) => (
                  <tr key={b.branchId} className="hover:bg-[#EEF4FF]/60 transition-colors">
                    <td className="py-3.5 px-6 font-bold text-[#101C36]">{b.branchName}</td>
                    <td className="py-3.5 px-4 font-mono text-xs font-bold text-[#2457D6]">
                      {b.code}
                    </td>
                    <td className="py-3.5 px-4 text-right tabular-nums font-semibold text-slate-700">
                      {b.totalConsignments}
                    </td>
                    <td className="py-3.5 px-4 text-right tabular-nums font-bold text-[#2457D6]">
                      {b.parcelsInStorage}
                    </td>
                    <td className="py-3.5 px-4 text-right tabular-nums font-bold text-emerald-700">
                      {b.parcelsCollected}
                    </td>
                    <td className="py-3.5 px-6 text-right tabular-nums font-bold text-rose-700">
                      {b.damagedCount}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Recent Consignments Table */}
      <section className="bg-white border border-[#DCE6FA] rounded-3xl overflow-hidden shadow-xs">
        <div className="px-6 py-4 bg-[#EEF4FF] border-b border-[#DCE6FA] flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-[#101C36]">Recent Consignments Received</h2>
            <p className="text-xs text-slate-600 mt-0.5">Latest recorded station shipments</p>
          </div>
          <button
            onClick={() => onNavigateToTab('consignments')}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-[#2457D6] hover:text-[#101C36] hover:underline whitespace-nowrap cursor-pointer"
          >
            <span>View all records</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {recentConsignments.length === 0 ? (
          <div className="text-center py-14 px-4 text-slate-500">
            <Package className="w-10 h-10 mx-auto text-[#C5D6F5] mb-2.5" />
            <p className="text-sm font-bold text-[#101C36]">No consignments registered yet</p>
            <p className="text-xs text-slate-500 mt-1">
              Click Intake Parcel above to register your first delivery.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-white text-slate-500 text-[11px] uppercase font-bold tracking-wider border-b border-[#DCE6FA]">
                <tr>
                  <th className="py-3.5 px-6">Code</th>
                  <th className="py-3.5 px-4">Receiver</th>
                  <th className="py-3.5 px-4">Carrier Driver</th>
                  <th className="py-3.5 px-4">Vehicle</th>
                  <th className="py-3.5 px-4 text-right">Remaining / Total</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-6 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF4FF]">
                {recentConsignments.map((c) => (
                  <tr
                    key={c.id}
                    onClick={() => onSelectConsignment(c)}
                    className="hover:bg-[#EEF4FF]/65 cursor-pointer transition-colors"
                  >
                    <td className="py-3.5 px-6 font-mono font-bold text-[#101C36]">{c.code}</td>
                    <td className="py-3.5 px-4">
                      <p className="font-semibold text-[#101C36]">
                        {c.receiverName || 'Unspecified Receiver'}
                      </p>
                      <p className="text-xs text-slate-500 tabular-nums">
                        {c.receiverPhone || 'No phone'}
                      </p>
                    </td>
                    <td className="py-3.5 px-4 text-slate-700 font-medium">{c.driverName || '—'}</td>
                    <td className="py-3.5 px-4 font-mono text-xs font-semibold text-slate-700">
                      {c.vehicleNumber || '—'}
                    </td>
                    <td className="py-3.5 px-4 text-right tabular-nums">
                      <span className="font-bold text-[#2457D6]">{c.remainingCount}</span>
                      <span className="text-slate-400"> / {c.parcelCount}</span>
                    </td>
                    <td className="py-3.5 px-4">{renderStatusIndicator(c.status)}</td>
                    <td className="py-3.5 px-6 text-right">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectConsignment(c);
                        }}
                        className="text-xs font-bold text-[#2457D6] hover:text-white px-3 py-1.5 rounded-lg bg-[#EEF4FF] hover:bg-[#2457D6] transition-colors cursor-pointer"
                      >
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* STATISTIC DRILLDOWN MODAL */}
      {activeStatModal && activeStatMeta && (
        <ModalPortal onClose={() => setActiveStatModal(null)}>
          <div
            onClick={() => setActiveStatModal(null)}
            role="dialog"
            aria-modal="true"
            aria-label={activeStatMeta.title}
            className="fixed inset-0 z-[100] bg-[#101C36]/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-hidden"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-3xl max-w-4xl w-full max-h-[88vh] sm:max-h-[90vh] flex flex-col shadow-2xl border border-[#DCE6FA] overflow-hidden animate-stoq-modal"
            >
            <div className="px-6 py-4 bg-[#101C36] text-white flex items-center justify-between">
              <div>
                <h3 className="text-base sm:text-lg font-bold text-white">
                  {activeStatMeta.title}{' '}
                  <span className="text-xs font-mono font-bold text-[#FF922E] ml-1.5">
                    ({activeRecords.length})
                  </span>
                </h3>
                <p className="text-xs text-slate-300 mt-0.5">{activeStatMeta.subtitle}</p>
              </div>
              <button
                onClick={() => setActiveStatModal(null)}
                className="text-slate-300 hover:text-white p-1.5 rounded-xl hover:bg-white/10 transition-colors cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="px-6 py-3.5 bg-[#EEF4FF] border-b border-[#DCE6FA] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#101C36]">
                <Info className="w-4 h-4 text-[#2457D6] shrink-0" />
                <span>{activeStatMeta.countLabel}</span>
              </div>

              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-[#2457D6] absolute left-3 top-2.5 pointer-events-none" />
                <input
                  type="text"
                  placeholder="Filter by code, driver, vehicle..."
                  value={modalSearch}
                  onChange={(e) => setModalSearch(e.target.value)}
                  className="w-full pl-9 pr-8 py-2 text-xs bg-white border border-[#C5D6F5] rounded-xl text-[#101C36] placeholder:text-slate-500 focus:border-[#2457D6] focus:outline-none"
                />
                {modalSearch && (
                  <button
                    onClick={() => setModalSearch('')}
                    className="absolute right-2.5 top-2 text-slate-400 hover:text-[#101C36] text-xs cursor-pointer"
                  >
                    ✕
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-y-auto flex-1 overscroll-contain divide-y divide-[#EEF4FF]">
              {activeRecords.length === 0 ? (
                <div className="text-center py-14 px-4 text-slate-400">
                  <Package className="w-10 h-10 mx-auto text-[#C5D6F5] mb-2" />
                  <p className="text-sm font-bold text-[#101C36]">No records match this filter</p>
                  <p className="text-xs text-slate-500 mt-1">
                    {modalSearch
                      ? 'Try a different search keyword.'
                      : 'No consignments recorded under this category.'}
                  </p>
                </div>
              ) : (
                activeRecords.map((c) => (
                  <div
                    key={c.id}
                    className="px-6 py-4 hover:bg-[#EEF4FF]/55 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div
                      onClick={() => {
                        setActiveStatModal(null);
                        onSelectConsignment(c);
                      }}
                      className="cursor-pointer flex-1 space-y-2"
                    >
                      <div className="flex flex-wrap items-center gap-3 text-xs">
                        <span className="font-mono font-bold text-[#101C36] text-sm">
                          {c.code}
                        </span>
                        <span className="text-slate-300">·</span>
                        {renderStatusIndicator(c.status)}
                        <span className="text-slate-300">·</span>
                        <span className="text-slate-500 tabular-nums">
                          {new Date(c.receivedAt).toLocaleDateString()}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                        <div>
                          <span className="text-[11px] text-slate-400 block">Receiver</span>
                          <span className="font-semibold text-[#101C36] truncate block">
                            {c.receiverName || 'Unspecified Receiver'}
                          </span>
                        </div>
                        <div>
                          <span className="text-[11px] text-slate-400 block">Carrier Driver</span>
                          <span className="font-semibold text-slate-800 truncate block">
                            {c.driverName || '—'}
                          </span>
                        </div>
                        <div>
                          <span className="text-[11px] text-slate-400 block">Vehicle Plate</span>
                          <span className="font-mono font-semibold text-slate-800 block">
                            {c.vehicleNumber || '—'}
                          </span>
                        </div>
                        <div>
                          <span className="text-[11px] text-slate-400 block">Parcels</span>
                          <span className="font-semibold text-[#2457D6] tabular-nums block">
                            {c.remainingCount} in store / {c.parcelCount} total
                          </span>
                        </div>
                      </div>

                      {c.storageLocation && (
                        <p className="text-[11px] text-slate-500">
                          Storage Bay: <span className="text-[#101C36] font-semibold">{c.storageLocation}</span>
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => {
                          setActiveStatModal(null);
                          onSelectConsignment(c);
                        }}
                        className="px-3.5 py-1.5 text-xs font-bold bg-[#EEF4FF] hover:bg-[#2457D6] text-[#2457D6] hover:text-white rounded-xl transition-colors cursor-pointer"
                      >
                        Inspect
                      </button>

                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeleteError(null);
                          setConfirmDeleteConsignment(c);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 border border-rose-200 rounded-xl transition-colors cursor-pointer"
                        title="Delete this record"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Delete</span>
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="px-6 py-3.5 bg-[#EEF4FF] border-t border-[#DCE6FA] flex justify-between items-center text-xs text-slate-600 shrink-0">
              <span>Showing {activeRecords.length} records</span>
              <button
                onClick={() => setActiveStatModal(null)}
                className="px-4 py-1.5 bg-white hover:bg-slate-50 border border-[#C5D6F5] text-[#101C36] font-semibold rounded-xl transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
        </ModalPortal>
      )}

      {/* CONFIRM DELETE MODAL */}
      {confirmDeleteConsignment && (
        <ModalPortal onClose={() => !deletingId && setConfirmDeleteConsignment(null)}>
          <div
            onClick={() => !deletingId && setConfirmDeleteConsignment(null)}
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[110] bg-[#101C36]/75 backdrop-blur-xs flex items-center justify-center p-4 overflow-hidden"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-3xl max-w-md w-full max-h-[90vh] overflow-y-auto overscroll-contain p-6 space-y-4 shadow-2xl border border-[#DCE6FA] animate-stoq-modal"
            >
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-600">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-[#101C36]">Delete Consignment Record?</h3>
                <span className="font-mono text-xs font-bold text-rose-700">
                  {confirmDeleteConsignment.code}
                </span>
              </div>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Permanently delete consignment{' '}
              <strong className="font-mono text-[#101C36]">{confirmDeleteConsignment.code}</strong>{' '}
              ({confirmDeleteConsignment.parcelCount} parcels
              {confirmDeleteConsignment.driverName ? ` · Driver ${confirmDeleteConsignment.driverName}` : ''}
              {confirmDeleteConsignment.vehicleNumber ? ` · Vehicle ${confirmDeleteConsignment.vehicleNumber}` : ''})?
            </p>

            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800">
              This removes the consignment, collection history, and audit entries from the database.
            </div>

            {deleteError && (
              <div className="p-3 bg-rose-50 border border-rose-300 rounded-xl text-xs text-rose-800 font-semibold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{deleteError}</span>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={!!deletingId}
                onClick={() => {
                  setDeleteError(null);
                  setConfirmDeleteConsignment(null);
                }}
                className="px-4 py-2 text-xs font-semibold bg-[#EEF4FF] hover:bg-[#DCE6FA] border border-[#C5D6F5] text-[#101C36] rounded-xl transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!!deletingId}
                onClick={() => handleDeleteConsignment(confirmDeleteConsignment)}
                className="px-4 py-2 text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white rounded-xl transition-colors inline-flex items-center gap-1.5 cursor-pointer"
              >
                {deletingId ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Deleting...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete Record</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
        </ModalPortal>
      )}
    </div>
  );
};
