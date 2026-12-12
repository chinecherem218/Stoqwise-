import React, { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../context/AuthContext';
import { useSync } from '../context/SyncContext';
import { SimpleDailyAccountingSummary } from '../types';
import { ExcelExportModal } from './ExcelExportModal';
import {
  FileSpreadsheet,
  AlertTriangle,
  ShieldCheck,
  Calendar,
  Banknote,
  PackageCheck,
  Warehouse,
} from 'lucide-react';

interface ReportsViewProps {
  onNavigateToBilling?: () => void;
}

export const ReportsView: React.FC<ReportsViewProps> = ({ onNavigateToBilling }) => {
  const { user } = useAuth();
  const { consignments, branches } = useSync();

  const [period, setPeriod] = useState<'today' | 'week' | 'month' | 'all'>('today');
  const [selectedDate, setSelectedDate] = useState<string>(() => new Date().toISOString().split('T')[0]);
  const [selectedBranch, setSelectedBranch] = useState<string>('all');
  const [accounting, setAccounting] = useState<SimpleDailyAccountingSummary | null>(null);
  const [loadingAccounting, setLoadingAccounting] = useState(false);
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);

  useEffect(() => {
    let active = true;
    async function loadSummary() {
      if (!user) return;
      try {
        setLoadingAccounting(true);
        const params = new URLSearchParams();
        if (selectedDate) params.set('date', selectedDate);
        if (selectedBranch) params.set('branchId', selectedBranch);
        const res = await fetch(`/api/reports/daily-summary?${params.toString()}`, {
          headers: {
            'x-user-id': user.id,
            'x-company-id': user.companyId,
          },
        });
        if (res.ok && active) {
          const data = await res.json();
          if (data.accounting) {
            setAccounting(data.accounting);
          }
        }
      } catch (e) {
        console.error(e);
      } finally {
        if (active) setLoadingAccounting(false);
      }
    }
    loadSummary();
    return () => {
      active = false;
    };
  }, [user, selectedDate, selectedBranch, consignments]);

  const now = new Date();
  const filteredConsignments = consignments.filter((c) => {
    if (selectedBranch !== 'all' && c.branchId !== selectedBranch) return false;

    const cDate = new Date(c.receivedAt);
    if (period === 'today') {
      return cDate.toDateString() === now.toDateString();
    } else if (period === 'week') {
      const oneWeekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      return cDate >= oneWeekAgo;
    } else if (period === 'month') {
      const oneMonthAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      return cDate >= oneMonthAgo;
    }
    return true;
  });

  const totalConsignments = filteredConsignments.length;
  const totalParcelsReceived = filteredConsignments.reduce((sum, c) => sum + c.parcelCount, 0);
  const totalParcelsCollected = filteredConsignments.reduce((sum, c) => sum + c.collectedCount, 0);
  const totalParcelsRemaining = filteredConsignments.reduce((sum, c) => sum + c.remainingCount, 0);
  const totalDamaged = filteredConsignments.filter((c) => c.isDamaged).length;

  const calculatedSum = totalParcelsCollected + totalParcelsRemaining;
  const hasDiscrepancy = calculatedSum !== totalParcelsReceived;
  const discrepancyDiff = Math.abs(calculatedSum - totalParcelsReceived);

  const branchMetrics = useMemo(() => {
    return branches.map((b) => {
      const bCons = filteredConsignments.filter((c) => c.branchId === b.id);
      const bTotal = bCons.reduce((s, c) => s + c.parcelCount, 0);
      const bCol = bCons.reduce((s, c) => s + c.collectedCount, 0);
      const bRem = bCons.reduce((s, c) => s + c.remainingCount, 0);
      const bDmg = bCons.filter((c) => c.isDamaged).length;
      const eff = bTotal > 0 ? Math.round((bCol / bTotal) * 100) : 100;
      return { branch: b, count: bCons.length, total: bTotal, collected: bCol, remaining: bRem, damaged: bDmg, eff };
    });
  }, [branches, filteredConsignments]);

  const handleExportExcel = () => {
    setIsExportModalOpen(true);
  };

  const collectedRatioPct =
    totalParcelsReceived > 0 ? Math.round((totalParcelsCollected / totalParcelsReceived) * 100) : 100;

  return (
    <div className="space-y-6">
      {/* Deep Navy Executive Analytics Header Strip */}
      <div className="relative rounded-3xl bg-stoq-navy-mesh text-white p-6 sm:p-7 overflow-hidden shadow-lg shadow-[#101C36]/15">
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[#FF922E] flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-[#FF922E]" />
              <span>Audit &amp; Reconciliation Suite</span>
            </p>
            <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight mt-1">
              Operational Reports &amp; Simple Daily Accounting
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 mt-1">
              Clear daily figures for goods collected, money paid, and goods remaining in store.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] bg-white border border-[#C5D6F5] rounded-xl text-xs font-semibold text-[#101C36]">
              <Calendar className="w-3.5 h-3.5 text-[#2457D6]" />
              <input
                type="date"
                value={selectedDate}
                max={new Date().toISOString().split('T')[0]}
                onChange={(e) => setSelectedDate(e.target.value || new Date().toISOString().split('T')[0])}
                className="bg-transparent focus:outline-none text-xs font-bold text-[#101C36] cursor-pointer"
                aria-label="Accounting date"
              />
            </label>

            <div className="inline-flex p-1 bg-white/10 rounded-xl border border-white/15 text-xs font-semibold">
              {(['today', 'week', 'month', 'all'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPeriod(p)}
                  className={`px-3.5 py-1.5 rounded-lg capitalize transition-all cursor-pointer ${
                    period === p
                      ? 'bg-[#2457D6] text-white shadow-sm'
                      : 'text-slate-200 hover:text-white'
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>

            {branches.length > 1 && (
              <select
                value={selectedBranch}
                onChange={(e) => setSelectedBranch(e.target.value)}
                className="px-3.5 py-2 min-h-[38px] bg-white border border-[#C5D6F5] rounded-xl text-xs font-semibold text-[#101C36] focus:outline-none cursor-pointer"
              >
                <option value="all">All Branches</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} [{b.code}]
                  </option>
                ))}
              </select>
            )}

            <button
              onClick={handleExportExcel}
              className="inline-flex items-center gap-2 px-4 py-2 min-h-[38px] bg-white hover:bg-[#EEF4FF] text-[#101C36] rounded-xl text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-sm"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
              <span>Export Excel</span>
            </button>
          </div>
        </div>
      </div>

      {/* Simple Daily Accounting (Strictly 3 Figures) */}
      <section className="bg-white rounded-3xl border border-[#DCE6FA] p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm sm:text-base font-bold text-[#101C36]">
              Simple Daily Accounting ({accounting?.date || selectedDate})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Only confirmed paid charges are counted. Unpaid (&ldquo;not paid&rdquo;) records are excluded.
            </p>
          </div>
          {loadingAccounting && (
            <span className="text-xs font-semibold text-[#2457D6]">Updating figures...</span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-5 rounded-2xl bg-[#EEF4FF] border border-[#C5D6F5] flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-[#2457D6]">
                1. Goods Collected
              </span>
              <PackageCheck className="w-4 h-4 text-[#2457D6]" />
            </div>
            <p className="text-3xl font-bold text-[#101C36] tabular-nums mt-2 leading-none">
              {accounting ? accounting.goodsCollected.toLocaleString() : '0'}
            </p>
            <p className="text-xs text-slate-600 mt-2">
              {accounting?.collectionEventsCount ?? 0} pickup release(s) recorded on {accounting?.date || selectedDate}
            </p>
          </div>

          <div className="p-5 rounded-2xl bg-emerald-50/70 border border-emerald-200 flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-emerald-800">
                2. Money Paid
              </span>
              <Banknote className="w-4 h-4 text-emerald-700" />
            </div>
            <p className="text-3xl font-bold text-emerald-800 tabular-nums mt-2 leading-none">
              ₦{(accounting?.totalMoneyPaidNgn ?? 0).toLocaleString()}
            </p>
            <div className="mt-2.5 pt-2.5 border-t border-emerald-200/80 grid grid-cols-2 gap-2 text-xs tabular-nums">
              <div>
                <span className="text-slate-600 block text-[11px]">Waybill Payment</span>
                <span className="font-bold text-[#101C36]">
                  ₦{(accounting?.waybillPaidNgn ?? 0).toLocaleString()}
                </span>
              </div>
              <div>
                <span className="text-slate-600 block text-[11px]">Storekeeping Payment</span>
                <span className="font-bold text-[#101C36]">
                  ₦{(accounting?.storekeepingPaidNgn ?? 0).toLocaleString()}
                </span>
              </div>
            </div>
          </div>

          <div className="p-5 rounded-2xl bg-[#101C36] text-white flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-[#FF922E]">
                3. Goods Remaining in Store
              </span>
              <Warehouse className="w-4 h-4 text-[#FF922E]" />
            </div>
            <p className="text-3xl font-bold text-white tabular-nums mt-2 leading-none">
              {(accounting?.goodsRemainingInStore ?? totalParcelsRemaining).toLocaleString()}
            </p>
            <p className="text-xs text-slate-300 mt-2">
              Across {accounting?.activeStoreConsignmentsCount ?? 0} consignment(s) currently in store
            </p>
          </div>
        </div>
      </section>

      {/* Reconciliation Verification Notice */}
      {hasDiscrepancy ? (
        <div className="bg-rose-50 border border-rose-200 p-4 rounded-2xl flex items-start gap-3 text-rose-900">
          <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <div className="text-xs space-y-1">
            <p className="font-bold text-sm">Discrepancy Detected in Records</p>
            <p className="tabular-nums">
              Collected ({totalParcelsCollected}) + Remaining ({totalParcelsRemaining}) = {calculatedSum}, differing from registered ({totalParcelsReceived}) by <strong>{discrepancyDiff} parcel(s)</strong>.
            </p>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-[#DCE6FA] border-l-4 border-l-emerald-500 px-5 py-3.5 rounded-2xl flex items-center gap-2.5 text-xs text-[#101C36] font-semibold tabular-nums shadow-2xs">
          <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>
            Database Reconciliation Verified: Received ({totalParcelsReceived}) = Collected ({totalParcelsCollected}) + Remaining ({totalParcelsRemaining}).
          </span>
        </div>
      )}

      {/* Asymmetric Analytics Split: Focal Dark Custody Module + Soft Blue Summary Strip & Visual Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left 4 cols: Deep Navy Active Custody Card */}
        <div className="lg:col-span-4 rounded-3xl bg-[#101C36] text-white p-6 flex flex-col justify-between shadow-md">
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-[#FF922E]">
              Remaining in Store
            </span>
            <p className="text-4xl font-bold text-white tabular-nums mt-2 leading-none">
              {totalParcelsRemaining}
            </p>
            <p className="text-xs text-slate-300 mt-2">
              Active parcel units currently under warehouse custody
            </p>
          </div>

          <div className="mt-6 pt-5 border-t border-white/10 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-300">Release Ratio</span>
              <span className="font-mono font-bold text-[#FF922E] tabular-nums">{collectedRatioPct}%</span>
            </div>
            <div className="w-full bg-white/10 rounded-full h-2.5 overflow-hidden">
              <div
                className="bg-gradient-to-r from-[#2457D6] to-[#FF922E] h-full rounded-full transition-all duration-500"
                style={{ width: `${collectedRatioPct}%` }}
              />
            </div>
            <div className="grid grid-cols-2 gap-3 pt-2 text-xs">
              <div>
                <span className="text-slate-400 block">Consignments</span>
                <span className="font-bold text-white text-base tabular-nums">{totalConsignments}</span>
              </div>
              <div>
                <span className="text-slate-400 block">Flagged Damaged</span>
                <span className="font-bold text-[#FF922E] text-base tabular-nums">{totalDamaged}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Right 8 cols: Soft Blue Operational Summary Metrics */}
        <div className="lg:col-span-8 bg-[#EEF4FF] rounded-3xl border border-[#DCE6FA] overflow-hidden shadow-xs flex flex-col">
          <div className="flex-1 grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#C5D6F5]">
            <div className="p-6 sm:p-7 flex flex-col justify-center">
              <span className="text-xs font-semibold text-slate-600 block">Parcels Received</span>
              <p className="text-3xl sm:text-4xl font-bold text-[#2457D6] tabular-nums mt-2 leading-none">
                {totalParcelsReceived}
              </p>
              <span className="text-xs text-slate-500 mt-2 block">Registered units</span>
            </div>

            <div className="p-6 sm:p-7 flex flex-col justify-center">
              <span className="text-xs font-semibold text-slate-600 block">Parcels Collected</span>
              <p className="text-3xl sm:text-4xl font-bold text-emerald-700 tabular-nums mt-2 leading-none">
                {totalParcelsCollected}
              </p>
              <span className="text-xs text-slate-500 mt-2 block">Signed &amp; picked up</span>
            </div>

            <div className="p-6 sm:p-7 flex flex-col justify-center">
              <span className="text-xs font-semibold text-slate-600 block">Active Branches</span>
              <p className="text-3xl sm:text-4xl font-bold text-[#101C36] tabular-nums mt-2 leading-none">
                {branches.length}
              </p>
              <span className="text-xs text-slate-500 mt-2 block">Reporting stations</span>
            </div>
          </div>
        </div>
      </div>

      {/* Branch Performance Comparison Table */}
      <div className="bg-white rounded-3xl border border-[#DCE6FA] overflow-hidden shadow-xs">
        <div className="px-6 py-4 bg-[#EEF4FF] border-b border-[#DCE6FA] flex items-center justify-between">
          <h2 className="text-sm sm:text-base font-bold text-[#101C36]">
            Branch Performance &amp; Backlog Comparison
          </h2>
          <span className="text-xs font-semibold text-[#2457D6] tabular-nums">
            {branches.length} {branches.length === 1 ? 'branch' : 'branches'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-white text-slate-500 text-[11px] uppercase font-bold tracking-wider border-b border-[#DCE6FA]">
              <tr>
                <th className="py-3.5 px-6">Station Branch</th>
                <th className="py-3.5 px-4 text-right">Consignments</th>
                <th className="py-3.5 px-4 text-right">Units Stored</th>
                <th className="py-3.5 px-4 text-right">Collected</th>
                <th className="py-3.5 px-4 text-right">Damaged</th>
                <th className="py-3.5 px-6 text-right">Clearance Efficiency</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEF4FF]">
              {branchMetrics.map(({ branch, count, remaining, collected, damaged, eff }) => (
                <tr key={branch.id} className="hover:bg-[#EEF4FF]/65 transition-colors">
                  <td className="py-3.5 px-6 font-bold text-[#101C36]">
                    {branch.name}{' '}
                    <span className="font-mono text-xs text-[#2457D6] font-semibold">[{branch.code}]</span>
                  </td>
                  <td className="py-3.5 px-4 text-right font-semibold text-[#101C36] tabular-nums">{count}</td>
                  <td className="py-3.5 px-4 text-right font-bold text-[#2457D6] tabular-nums">{remaining}</td>
                  <td className="py-3.5 px-4 text-right font-bold text-emerald-700 tabular-nums">{collected}</td>
                  <td className="py-3.5 px-4 text-right font-bold text-rose-600 tabular-nums">{damaged}</td>
                  <td className="py-3.5 px-6 text-right tabular-nums">
                    <div className="inline-flex items-center gap-2.5">
                      <div className="w-20 bg-[#EEF4FF] rounded-full h-2 overflow-hidden hidden sm:block">
                        <div
                          className="bg-gradient-to-r from-[#2457D6] to-[#FF922E] h-full rounded-full"
                          style={{ width: `${eff}%` }}
                        />
                      </div>
                      <span className="font-bold text-[#101C36] w-10 text-right">{eff}%</span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <ExcelExportModal
        isOpen={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
        onNavigateToBilling={onNavigateToBilling}
      />
    </div>
  );
};
