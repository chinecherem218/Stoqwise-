import React, { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { buildFormattedConsignmentExcel } from '../utils/exportUtils';
import { ModalPortal } from './ModalPortal';
import {
  FileSpreadsheet,
  X,
  Lock,
  Calendar,
  CheckSquare,
  Layers,
  AlertTriangle,
  Download,
  ArrowRight,
} from 'lucide-react';

interface ExcelExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedIds?: string[];
  onNavigateToBilling?: () => void;
}

export const ExcelExportModal: React.FC<ExcelExportModalProps> = ({
  isOpen,
  onClose,
  selectedIds = [],
  onNavigateToBilling,
}) => {
  const { user, company, subscription } = useAuth();
  const [scope, setScope] = useState<'all' | 'selected' | 'date_range'>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const hasAccess = subscription ? subscription.hasFullAccess : true;

  const handleExport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !hasAccess) return;

    if (scope === 'selected' && selectedIds.length === 0) {
      setError('Please select one or more parcel rows in the manifest first.');
      return;
    }

    if (scope === 'date_range' && !dateFrom && !dateTo) {
      setError('Select at least a start date or end date.');
      return;
    }

    setExporting(true);
    setError(null);

    try {
      const params = new URLSearchParams();
      params.set('scope', scope);
      if (scope === 'selected') {
        params.set('ids', selectedIds.join(','));
      }
      if (scope === 'date_range') {
        if (dateFrom) params.set('dateFrom', dateFrom);
        if (dateTo) params.set('dateTo', dateTo);
      }

      const res = await fetch(`/api/exports/consignments?${params.toString()}`, {
        headers: {
          'x-user-id': user.id,
          'x-company-id': user.companyId,
        },
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Unable to prepare Excel export.');
      }

      const rows = data.rows || [];
      if (rows.length === 0) {
        setError('No parcel records matched your selected export filter.');
        setExporting(false);
        return;
      }

      const safeCode = (company?.code || 'STOQWISE').replace(/[^a-zA-Z0-9_-]/g, '');
      const dateStamp = new Date().toISOString().split('T')[0];
      const scopeSuffix =
        scope === 'selected' ? 'selected' : scope === 'date_range' ? 'range' : 'all';
      buildFormattedConsignmentExcel(rows, `${safeCode}_parcels_${scopeSuffix}_${dateStamp}.xlsx`);
      onClose();
    } catch (err: any) {
      setError(err.message || 'Failed to generate Excel file.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <ModalPortal onClose={() => !exporting && onClose()}>
      <div
        onClick={() => !exporting && onClose()}
        role="dialog"
        aria-modal="true"
        className="fixed inset-0 z-[100] bg-[#101C36]/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-hidden"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="bg-white rounded-3xl max-w-lg w-full max-h-[90vh] flex flex-col shadow-2xl border border-[#DCE6FA] overflow-hidden animate-stoq-modal"
        >
          <div className="bg-[#101C36] text-white px-6 py-4 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-white/10 text-[#FF922E] flex items-center justify-center shrink-0">
                <FileSpreadsheet className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-white text-base">Export Parcel Records to Excel</h3>
                <p className="text-xs text-slate-300">
                  Generates a read-only .xlsx copy without altering stored data
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={exporting}
              className="p-1.5 text-slate-300 hover:text-white rounded-xl hover:bg-white/10 cursor-pointer"
              aria-label="Close export modal"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {!hasAccess ? (
            <div className="p-6 space-y-5 overflow-y-auto overscroll-contain">
              <div className="p-4 rounded-2xl bg-[#EEF4FF] border border-[#C5D6F5] flex items-start gap-3">
                <Lock className="w-5 h-5 text-[#2457D6] shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="text-sm font-bold text-[#101C36]">
                    STOQWISE Pro Required for Excel Export
                  </p>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {subscription?.isSuspended
                      ? 'Your company account is currently suspended. Please review billing or contact support.'
                      : `Your ${subscription?.trialDays ?? 14}-day free trial or STOQWISE subscription has ended. Your existing parcel records remain safely stored, and Excel export resumes once STOQWISE PRO (₦${(subscription?.proPriceNgn ?? 10000).toLocaleString()}/month) or STOQWISE BUSINESS (₦${(subscription?.businessPriceNgn ?? 15000).toLocaleString()}/month) is activated.`}
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[#DCE6FA]">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 min-h-[42px] bg-[#EEF4FF] hover:bg-[#DCE6FA] text-[#101C36] font-semibold text-xs rounded-xl cursor-pointer"
                >
                  Close
                </button>
                {onNavigateToBilling && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onNavigateToBilling();
                    }}
                    className="inline-flex items-center gap-1.5 px-5 py-2.5 min-h-[42px] bg-gradient-to-r from-[#2457D6] to-[#1D46B8] text-white font-bold text-xs rounded-xl cursor-pointer shadow-sm"
                  >
                    <span>Go to Subscription &amp; Billing</span>
                    <ArrowRight className="w-3.5 h-3.5 text-[#FF922E]" />
                  </button>
                )}
              </div>
            </div>
          ) : (
            <form onSubmit={handleExport} className="p-6 space-y-5 overflow-y-auto overscroll-contain">
              {error && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div className="space-y-2.5">
                <span className="text-xs font-bold text-[#101C36] block">
                  Choose Export Scope
                </span>

                <label
                  className={`flex items-start gap-3 p-3.5 rounded-2xl border transition-all cursor-pointer ${
                    scope === 'all'
                      ? 'bg-[#EEF4FF] border-[#2457D6]'
                      : 'bg-white border-[#DCE6FA] hover:border-[#C5D6F5]'
                  }`}
                >
                  <input
                    type="radio"
                    name="exportScope"
                    checked={scope === 'all'}
                    onChange={() => {
                      setScope('all');
                      setError(null);
                    }}
                    className="mt-0.5 text-[#2457D6]"
                  />
                  <div className="flex-1">
                    <div className="flex items-center gap-2 text-xs font-bold text-[#101C36]">
                      <Layers className="w-4 h-4 text-[#2457D6]" />
                      <span>All Records</span>
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Export every parcel consignment currently recorded for your company.
                    </p>
                  </div>
                </label>

                <label
                  className={`flex items-start gap-3 p-3.5 rounded-2xl border transition-all ${
                    selectedIds.length === 0 ? 'opacity-65 cursor-not-allowed' : 'cursor-pointer'
                  } ${
                    scope === 'selected'
                      ? 'bg-[#EEF4FF] border-[#2457D6]'
                      : 'bg-white border-[#DCE6FA] hover:border-[#C5D6F5]'
                  }`}
                >
                  <input
                    type="radio"
                    name="exportScope"
                    disabled={selectedIds.length === 0}
                    checked={scope === 'selected'}
                    onChange={() => {
                      setScope('selected');
                      setError(null);
                    }}
                    className="mt-0.5 text-[#2457D6]"
                  />
                  <div className="flex-1">
                    <div className="flex items-center justify-between gap-2 text-xs font-bold text-[#101C36]">
                      <span className="inline-flex items-center gap-2">
                        <CheckSquare className="w-4 h-4 text-[#2457D6]" />
                        <span>Selected Records</span>
                      </span>
                      <span className="font-mono text-[#2457D6] tabular-nums">
                        {selectedIds.length} selected
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {selectedIds.length > 0
                        ? `Export only the ${selectedIds.length} checked row(s) from your table.`
                        : 'Select checkboxes in the Consignments table to export specific rows.'}
                    </p>
                  </div>
                </label>

                <label
                  className={`flex items-start gap-3 p-3.5 rounded-2xl border transition-all cursor-pointer ${
                    scope === 'date_range'
                      ? 'bg-[#EEF4FF] border-[#2457D6]'
                      : 'bg-white border-[#DCE6FA] hover:border-[#C5D6F5]'
                  }`}
                >
                  <input
                    type="radio"
                    name="exportScope"
                    checked={scope === 'date_range'}
                    onChange={() => {
                      setScope('date_range');
                      setError(null);
                    }}
                    className="mt-0.5 text-[#2457D6]"
                  />
                  <div className="flex-1 space-y-2.5">
                    <div>
                      <div className="flex items-center gap-2 text-xs font-bold text-[#101C36]">
                        <Calendar className="w-4 h-4 text-[#FF922E]" />
                        <span>Date Range (by Parcel Registration Date)</span>
                      </div>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Export consignments registered within a custom start and end date.
                      </p>
                    </div>

                    {scope === 'date_range' && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                            From Date
                          </label>
                          <input
                            type="date"
                            value={dateFrom}
                            onChange={(e) => setDateFrom(e.target.value)}
                            className="w-full px-3 py-2 bg-white border border-[#C5D6F5] rounded-xl text-xs font-medium text-[#101C36] focus:outline-none focus:border-[#2457D6]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                            To Date
                          </label>
                          <input
                            type="date"
                            value={dateTo}
                            onChange={(e) => setDateTo(e.target.value)}
                            className="w-full px-3 py-2 bg-white border border-[#C5D6F5] rounded-xl text-xs font-medium text-[#101C36] focus:outline-none focus:border-[#2457D6]"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </label>
              </div>

              <div className="text-[11px] text-slate-500 border-t border-[#DCE6FA] pt-3">
                Includes Waybill Code, Registration Date, Sender &amp; Receiver Contacts, Parcel Description, Quantity, Driver &amp; Bus Info, Kept Location, Status, Collection Date, Company Name, and Export Timestamp.
              </div>

              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={exporting}
                  className="w-1/3 py-2.5 min-h-[42px] bg-[#EEF4FF] hover:bg-[#DCE6FA] border border-[#C5D6F5] text-[#101C36] font-semibold text-xs rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={exporting}
                  className="w-2/3 py-2.5 min-h-[42px] bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#1D46B8] hover:to-[#16389A] text-white font-bold text-xs rounded-xl flex items-center justify-center gap-2 cursor-pointer shadow-sm"
                >
                  <Download className="w-4 h-4 text-[#FF922E]" />
                  <span>{exporting ? 'Preparing Spreadsheet...' : 'Download Excel (.xlsx)'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </ModalPortal>
  );
};
