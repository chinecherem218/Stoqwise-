import React, { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { useSync } from '../context/SyncContext';
import { MissingParcelReport, Consignment } from '../types';
import {
  Clock,
  AlertTriangle,
  QrCode,
  CheckCircle2,
  Printer,
} from 'lucide-react';

export const StorekeeperToolsView: React.FC = () => {
  const { user } = useAuth();
  const { consignments, branches } = useSync();

  const [activeTab, setActiveTab] = useState<'aging' | 'missing' | 'labels'>('aging');

  const [missingReports, setMissingReports] = useState<MissingParcelReport[]>([]);
  const [missingCode, setMissingCode] = useState('');
  const [missingCount, setMissingCount] = useState(1);
  const [lastLocation, setLastLocation] = useState('');
  const [missingNotes, setMissingNotes] = useState('');
  const [submittingMissing, setSubmittingMissing] = useState(false);
  const [missingSuccess, setMissingSuccess] = useState(false);

  const [labelCode, setLabelCode] = useState('');
  const [selectedConsignment, setSelectedConsignment] = useState<Consignment | null>(null);

  const loadData = () => {
    if (!user) return;
    const headers = {
      'x-user-id': user.id,
      'x-company-id': user.companyId,
    };

    fetch('/api/missing-reports', { headers })
      .then((r) => r.json())
      .then((d) => setMissingReports(d.missingReports || []));
  };

  useEffect(() => {
    loadData();
  }, [user]);

  const now = new Date().getTime();
  const agingParcels = consignments
    .filter((c) => c.remainingCount > 0)
    .map((c) => {
      const receivedTime = new Date(c.receivedAt || c.createdAt).getTime();
      const daysInStore = Math.floor((now - receivedTime) / (1000 * 3600 * 24));
      return { ...c, daysInStore };
    })
    .sort((a, b) => b.daysInStore - a.daysInStore);

  const sevenDaysPlus = agingParcels.filter((c) => c.daysInStore >= 7 && c.daysInStore < 14);
  const fourteenDaysPlus = agingParcels.filter((c) => c.daysInStore >= 14);

  const handleCreateMissingReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!missingCode.trim() || !user) return;

    setSubmittingMissing(true);
    setMissingSuccess(false);

    try {
      const res = await fetch('/api/missing-reports', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': user.id,
          'x-company-id': user.companyId,
        },
        body: JSON.stringify({
          consignmentCode: missingCode.trim().toUpperCase(),
          missingCount,
          lastKnownLocation: lastLocation.trim() || 'Storehouse Shelf',
          notes: missingNotes.trim(),
          branchId: user.branchId || branches[0]?.id,
        }),
      });

      if (res.ok) {
        setMissingCode('');
        setLastLocation('');
        setMissingNotes('');
        setMissingSuccess(true);
        loadData();
      }
    } catch (e) {
      console.error(e);
    } finally {
      setSubmittingMissing(false);
    }
  };

  const handleUpdateMissingStatus = async (id: string, status: string) => {
    if (!user) return;
    try {
      await fetch(`/api/missing-reports/${id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': user.id,
          'x-company-id': user.companyId,
        },
        body: JSON.stringify({ investigationStatus: status }),
      });
      loadData();
    } catch (e) {}
  };

  const handleLookupLabel = (codeToFind: string) => {
    const clean = codeToFind.trim().toUpperCase();
    const found = consignments.find((c) => c.code.toUpperCase() === clean);
    setSelectedConsignment(found || null);
  };

  return (
    <div className="space-y-6">
      {/* Deep Navy Architectural Header & Tabs */}
      <div className="rounded-3xl bg-stoq-navy-mesh text-white p-6 sm:p-7 shadow-lg shadow-[#101C36]/15 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-[#FF922E] flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-[#FF922E]" />
            <span>Custody Controls</span>
          </p>
          <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight mt-1">
            Storekeeper Operations Hub
          </h1>
          <p className="text-xs sm:text-sm text-slate-300 mt-1">
            Parcel aging alerts, missing item investigations, and printable waybill stickers.
          </p>
        </div>

        <div className="inline-flex p-1 bg-white/10 rounded-xl border border-white/15 text-xs font-bold shrink-0 overflow-x-auto max-w-full">
          <button
            type="button"
            onClick={() => setActiveTab('aging')}
            className={`px-3.5 py-1.5 rounded-lg transition-all inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer tabular-nums ${
              activeTab === 'aging'
                ? 'bg-[#2457D6] text-white shadow-sm'
                : 'text-slate-200 hover:text-white'
            }`}
          >
            <Clock className="w-3.5 h-3.5 text-[#FF922E]" />
            <span>Aging Alerts ({sevenDaysPlus.length + fourteenDaysPlus.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('missing')}
            className={`px-3.5 py-1.5 rounded-lg transition-all inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer tabular-nums ${
              activeTab === 'missing'
                ? 'bg-[#2457D6] text-white shadow-sm'
                : 'text-slate-200 hover:text-white'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
            <span>Missing Reports ({missingReports.filter((r) => r.investigationStatus === 'investigating').length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('labels')}
            className={`px-3.5 py-1.5 rounded-lg transition-all inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              activeTab === 'labels'
                ? 'bg-[#2457D6] text-white shadow-sm'
                : 'text-slate-200 hover:text-white'
            }`}
          >
            <QrCode className="w-3.5 h-3.5 text-[#9EC0FF]" />
            <span>Waybill Labels</span>
          </button>
        </div>
      </div>

      {/* 1. AGING PARCEL ALERTS */}
      {activeTab === 'aging' && (
        <div className="space-y-6">
          {/* Unified Hairline 2-Column KPI Strip */}
          <div className="bg-white rounded-3xl border border-[#DCE6FA] grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-[#DCE6FA] overflow-hidden shadow-xs">
            <div className="p-5 sm:p-6 bg-[#FFF9F2]">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-[#B85908]">
                  Moderate Aging (7–13 Days)
                </span>
                <span className="w-2.5 h-2.5 rounded-full bg-[#FF922E]" />
              </div>
              <p className="text-2xl sm:text-3xl font-bold text-[#101C36] tabular-nums mt-2">
                {sevenDaysPlus.length}
              </p>
              <p className="text-xs text-slate-600 mt-1">
                Awaiting pickup for over a week. Recommend sending customer reminder.
              </p>
            </div>

            <div className="p-5 sm:p-6">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-rose-700">
                  Critical Aging (14+ Days Overdue)
                </span>
                <span className="w-2.5 h-2.5 rounded-full bg-rose-600" />
              </div>
              <p className="text-2xl sm:text-3xl font-bold text-rose-700 tabular-nums mt-2">
                {fourteenDaysPlus.length}
              </p>
              <p className="text-xs text-slate-600 mt-1">
                Eligible for demurrage / long-term holding surcharge under terminal guidelines.
              </p>
            </div>
          </div>

          <div className="bg-white border border-[#DCE6FA] rounded-3xl overflow-hidden shadow-xs">
            <div className="px-6 py-4 bg-[#EEF4FF] border-b border-[#DCE6FA] flex items-center justify-between">
              <h2 className="font-bold text-[#101C36] text-sm sm:text-base">Aging Parcel Manifest in Store</h2>
              <span className="text-xs font-semibold text-[#2457D6]">Sorted by days in storage</span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead className="bg-white text-slate-500 font-bold uppercase text-[11px] tracking-wider border-b border-[#DCE6FA]">
                  <tr>
                    <th className="px-6 py-3.5">Code</th>
                    <th className="px-4 py-3.5">Days in Store</th>
                    <th className="px-4 py-3.5 text-right">Remaining</th>
                    <th className="px-4 py-3.5">Receiver</th>
                    <th className="px-4 py-3.5">Driver / Vehicle</th>
                    <th className="px-4 py-3.5">Shelf</th>
                    <th className="px-6 py-3.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF4FF]">
                  {agingParcels.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-6 py-10 text-center text-slate-500">
                        No parcels in storage currently. All received parcels are collected.
                      </td>
                    </tr>
                  ) : (
                    agingParcels.map((c) => {
                      const isCritical = c.daysInStore >= 14;
                      const isModerate = c.daysInStore >= 7 && c.daysInStore < 14;
                      return (
                        <tr key={c.id} className="hover:bg-[#EEF4FF]/65 transition-colors">
                          <td className="px-6 py-3.5 font-mono font-bold text-[#2457D6] whitespace-nowrap">
                            {c.code}
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1.5 text-xs font-bold tabular-nums ${
                                isCritical
                                  ? 'text-rose-700'
                                  : isModerate
                                  ? 'text-[#B85908]'
                                  : 'text-slate-600'
                              }`}
                            >
                              <span
                                className={`w-2 h-2 rounded-full ${
                                  isCritical
                                    ? 'bg-rose-600'
                                    : isModerate
                                    ? 'bg-[#FF922E]'
                                    : 'bg-slate-400'
                                }`}
                              />
                              <span>
                                {c.daysInStore} day{c.daysInStore === 1 ? '' : 's'}
                              </span>
                            </span>
                          </td>
                          <td className="px-4 py-3.5 text-right font-bold text-[#101C36] tabular-nums whitespace-nowrap">
                            {c.remainingCount} / {c.parcelCount}
                          </td>
                          <td className="px-4 py-3.5 text-[#101C36]">
                            <div className="font-semibold">{c.receiverName || 'Unspecified'}</div>
                            {c.receiverPhone && (
                              <div className="text-slate-500 text-xs tabular-nums">{c.receiverPhone}</div>
                            )}
                          </td>
                          <td className="px-4 py-3.5 text-slate-600 text-xs">
                            {c.driverName} ({c.vehicleNumber})
                          </td>
                          <td className="px-4 py-3.5 font-semibold text-[#101C36]">
                            {c.storageLocation}
                          </td>
                          <td className="px-6 py-3.5 text-right whitespace-nowrap">
                            {c.receiverPhone ? (
                              <a
                                href={`tel:${c.receiverPhone}`}
                                className="px-3.5 py-1.5 bg-[#EEF4FF] hover:bg-[#2457D6] text-[#2457D6] hover:text-white rounded-xl font-bold text-xs transition-colors"
                              >
                                Call Consignee
                              </a>
                            ) : (
                              <span className="text-slate-400 text-xs">No Phone</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 2. MISSING PARCEL REPORTING */}
      {activeTab === 'missing' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          <div className="lg:col-span-1 bg-white border border-[#DCE6FA] rounded-3xl p-6 space-y-4 shadow-xs">
            <div>
              <h2 className="font-bold text-[#101C36] text-base">Report Missing Parcel</h2>
              <p className="text-xs text-slate-500 mt-1">
                Trigger formal investigation when a parcel cannot be located during dispatch or collection.
              </p>
            </div>

            {missingSuccess && (
              <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 p-3 rounded-xl text-xs flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>Incident report recorded and logged for supervisor review.</span>
              </div>
            )}

            <form onSubmit={handleCreateMissingReport} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                  Consignment Code *
                </label>
                <input
                  type="text"
                  required
                  value={missingCode}
                  onChange={(e) => setMissingCode(e.target.value.toUpperCase())}
                  placeholder="e.g. 58321 or 12A456"
                  className="w-full px-3.5 py-2.5 min-h-[44px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm font-mono uppercase text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-3 focus:ring-[#2457D6]/15"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                    Missing Qty *
                  </label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={missingCount}
                    onChange={(e) => setMissingCount(parseInt(e.target.value, 10) || 1)}
                    className="w-full px-3 py-2.5 min-h-[44px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm tabular-nums text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                    Last Location
                  </label>
                  <input
                    type="text"
                    value={lastLocation}
                    onChange={(e) => setLastLocation(e.target.value)}
                    placeholder="Shelf A2"
                    className="w-full px-3 py-2.5 min-h-[44px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                  Investigation Details
                </label>
                <textarea
                  rows={3}
                  value={missingNotes}
                  onChange={(e) => setMissingNotes(e.target.value)}
                  placeholder="Describe when the parcel was last seen, receiver name, or driver details..."
                  className="w-full px-3.5 py-2.5 bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-3 focus:ring-[#2457D6]/15"
                />
              </div>

              <button
                type="submit"
                disabled={submittingMissing || !missingCode.trim()}
                className="w-full py-2.5 min-h-[44px] bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-bold rounded-xl text-xs transition-colors cursor-pointer shadow-xs"
              >
                {submittingMissing ? 'Submitting Report...' : 'File Investigation Report'}
              </button>
            </form>
          </div>

          <div className="lg:col-span-2 bg-white border border-[#DCE6FA] rounded-3xl overflow-hidden shadow-xs">
            <div className="px-6 py-4 bg-[#EEF4FF] border-b border-[#DCE6FA]">
              <h2 className="font-bold text-[#101C36] text-base">Active Incident Investigations</h2>
            </div>

            <div className="divide-y divide-[#EEF4FF]">
              {missingReports.length === 0 ? (
                <div className="py-12 text-center text-slate-500 text-sm px-6">
                  No missing parcel reports filed. Storehouse custody is 100% accounted for.
                </div>
              ) : (
                missingReports.map((r) => (
                  <div
                    key={r.id}
                    className="p-5 space-y-2.5 hover:bg-[#EEF4FF]/50 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-3">
                        <span className="font-mono font-bold text-base text-[#2457D6]">
                          {r.consignmentCode}
                        </span>
                        <span className="text-xs font-bold text-[#101C36] tabular-nums">
                          Missing: {r.missingCount} unit{r.missingCount > 1 ? 's' : ''}
                        </span>
                      </div>
                      <select
                        value={r.investigationStatus}
                        onChange={(e) => handleUpdateMissingStatus(r.id, e.target.value)}
                        className={`text-xs font-bold px-3 py-1.5 rounded-xl border cursor-pointer ${
                          r.investigationStatus === 'investigating'
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : r.investigationStatus === 'found'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-[#EEF4FF] text-[#101C36] border-[#C5D6F5]'
                        }`}
                      >
                        <option value="investigating">Investigating</option>
                        <option value="found">Found / Restored</option>
                        <option value="compensated">Compensated</option>
                        <option value="closed">Closed</option>
                      </select>
                    </div>

                    <div className="text-xs text-slate-500">
                      Reported by <strong className="text-[#101C36]">{r.reportedByName}</strong> · Last seen at{' '}
                      <strong className="text-[#101C36]">{r.lastKnownLocation}</strong> ·{' '}
                      <span className="tabular-nums">{new Date(r.reportedAt).toLocaleDateString()}</span>
                    </div>

                    {r.notes && (
                      <p className="text-xs text-[#101C36] pt-1">
                        {r.notes}
                      </p>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* 3. BARCODE & QR LABELS */}
      {activeTab === 'labels' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
          <div className="bg-white border border-[#DCE6FA] rounded-3xl p-6 space-y-4 shadow-xs">
            <div>
              <h2 className="font-bold text-[#101C36] text-base flex items-center gap-2">
                <QrCode className="w-4 h-4 text-[#2457D6]" />
                <span>Consignment Label Lookup</span>
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Generate printable official STOQWISE parcel sticker for any 5-digit or 6-character waybill code.
              </p>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={labelCode}
                onChange={(e) => setLabelCode(e.target.value.toUpperCase())}
                placeholder="Enter waybill code (e.g. 58321, 12A456)..."
                className="flex-1 px-3.5 py-2.5 min-h-[44px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm font-mono uppercase text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => handleLookupLabel(labelCode)}
                className="px-5 py-2.5 min-h-[44px] bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#1D46B8] hover:to-[#16389A] text-white rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap shadow-sm"
              >
                Lookup
              </button>
            </div>

            <div className="pt-3 border-t border-[#DCE6FA]">
              <span className="text-xs font-bold text-[#101C36] block mb-2">
                Recent Intake Consignments
              </span>
              <div className="max-h-60 overflow-y-auto divide-y divide-[#EEF4FF] border border-[#DCE6FA] rounded-2xl">
                {consignments.slice(0, 10).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setLabelCode(c.code);
                      setSelectedConsignment(c);
                    }}
                    className={`w-full text-left px-4 py-3 flex items-center justify-between text-xs transition-colors cursor-pointer ${
                      selectedConsignment?.id === c.id
                        ? 'bg-[#EEF4FF] text-[#2457D6] font-bold'
                        : 'hover:bg-[#EEF4FF]/60 text-[#101C36]'
                    }`}
                  >
                    <span className="font-mono font-bold">{c.code}</span>
                    <span className="text-slate-500 tabular-nums">{c.driverName} ({c.parcelCount} parcels)</span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Printable Label Preview */}
          <div className="bg-white border border-[#DCE6FA] rounded-3xl p-6 shadow-xs">
            {selectedConsignment ? (
              <div className="space-y-4">
                <div className="flex justify-between items-center pb-3 border-b border-[#DCE6FA]">
                  <h3 className="font-bold text-[#101C36] text-sm">Printable Sticker Label</h3>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="px-4 py-2 bg-[#101C36] hover:bg-[#1A2D54] text-white text-xs font-bold rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5 text-[#FF922E]" />
                    <span>Print Label</span>
                  </button>
                </div>

                <div className="border-2 border-dashed border-[#C5D6F5] p-6 rounded-2xl bg-[#EEF4FF] text-center space-y-4 max-w-sm mx-auto print:border-black print:bg-white">
                  <div className="text-xs font-bold tracking-widest text-[#101C36] uppercase">
                    STOQWISE LOGISTICS VERIFIED
                  </div>
                  <div className="p-4 bg-white border border-[#C5D6F5] rounded-2xl inline-block">
                    <QrCode className="w-24 h-24 text-[#101C36] mx-auto" />
                  </div>
                  <div>
                    <span className="text-3xl font-bold font-mono tracking-wider text-[#2457D6] block">
                      {selectedConsignment.code}
                    </span>
                    <span className="text-xs text-slate-500">
                      {selectedConsignment.parcelCount === 1 ? 'Single Parcel Code' : 'Multi-Parcel Batch Code'}
                    </span>
                  </div>

                  <div className="text-xs text-slate-700 space-y-1 border-t border-[#C5D6F5] pt-3 text-left">
                    <div><strong>Driver:</strong> {selectedConsignment.driverName}</div>
                    <div><strong>Vehicle:</strong> {selectedConsignment.vehicleNumber}</div>
                    <div><strong>Storage:</strong> {selectedConsignment.storageLocation}</div>
                    <div><strong>Consignee:</strong> {selectedConsignment.receiverName || 'Unspecified'}</div>
                    <div className="tabular-nums"><strong>Quantity:</strong> {selectedConsignment.parcelCount} unit{selectedConsignment.parcelCount > 1 ? 's' : ''}</div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-16 text-center text-slate-500 text-sm">
                Select or look up a consignment code to display its printable label.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
