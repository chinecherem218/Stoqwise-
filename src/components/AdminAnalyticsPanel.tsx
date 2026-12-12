import React, { useState, useMemo } from 'react';
import { Calendar, Building2, Activity, TrendingUp, Users, Package, DollarSign } from 'lucide-react';

export interface AdminAnalyticsPayload {
  range: string;
  startDate: string;
  endDate: string;
  granularity: 'hour' | 'day' | 'month';
  summary: {
    newCompanies: number;
    newUsers: number;
    consignmentsCount: number;
    parcelsReceived: number;
    parcelsCollected: number;
    subscriptionRevenueNgn: number;
  };
  charts: {
    companyGrowth: Array<{ dateKey: string; label: string; count: number }>;
    userGrowth: Array<{ dateKey: string; label: string; count: number }>;
    dailyConsignments: Array<{ dateKey: string; label: string; consignments: number; parcelsReceived: number }>;
    monthlyConsignments: Array<{ dateKey: string; label: string; consignments: number; parcelsReceived: number }>;
    parcelsReceivedVsCollected: Array<{ dateKey: string; label: string; received: number; collected: number }>;
    subscriptionRevenueOverTime: Array<{ dateKey: string; label: string; revenueNgn: number; paymentsCount: number }>;
  };
  adoption: {
    totalCompanies: number;
    activeCount: number;
    zeroActivityCount: number;
    adoptionRatePct: number;
    activeCompanies: Array<{ id: string; name: string; code: string; lastActivityAt: string }>;
    zeroActivityCompanies: Array<{ id: string; name: string; code: string; lastActivityAt: string }>;
  };
  companyAnalytics: Array<{
    id: string;
    name: string;
    code: string;
    registrationDate: string;
    consignmentsCount: number;
    parcelsReceived: number;
    parcelsCollected: number;
    pendingCollections: number;
    periodConsignmentsCount: number;
    periodParcelsReceived: number;
    periodParcelsCollected: number;
    registeredUsers: number;
    lastActivityAt: string;
    isActiveInPeriod: boolean;
    subscriptionStatus: string;
    planName: string;
  }>;
}

interface AdminAnalyticsPanelProps {
  analytics: AdminAnalyticsPayload | null;
  loading: boolean;
  range: string;
  dateFrom: string;
  dateTo: string;
  onChangeRange: (nextRange: string) => void;
  onChangeDateFrom: (val: string) => void;
  onChangeDateTo: (val: string) => void;
  onApplyCustom: () => void;
}

const RANGE_OPTIONS = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'this_week', label: 'This Week' },
  { id: 'this_month', label: 'This Month' },
  { id: 'previous_month', label: 'Previous Month' },
  { id: 'this_year', label: 'This Year' },
  { id: 'custom', label: 'Custom' },
];

const SimpleBarChartCard: React.FC<{
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  series: Array<{ label: string; value: number; secondaryValue?: number; tooltip?: string }>;
  primaryColor: string;
  secondaryColor?: string;
  primaryLabel?: string;
  secondaryLabel?: string;
  formatValue?: (val: number) => string;
}> = ({
  title,
  subtitle,
  icon,
  series,
  primaryColor,
  secondaryColor,
  primaryLabel,
  secondaryLabel,
  formatValue = (v) => v.toLocaleString(),
}) => {
  const maxVal = Math.max(
    1,
    ...series.map((s) => Math.max(s.value, s.secondaryValue ?? 0))
  );

  // Thin out x-axis labels nicely if there are many points
  const step = series.length > 16 ? Math.ceil(series.length / 8) : series.length > 10 ? 2 : 1;

  return (
    <div className="bg-white rounded-3xl border border-[#DCE6FA] p-5 sm:p-6 shadow-xs flex flex-col justify-between gap-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-[#101C36] flex items-center gap-2">
            {icon}
            <span>{title}</span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
        </div>
        {secondaryLabel && secondaryColor && (
          <div className="flex items-center gap-3 text-[11px] font-semibold text-slate-600 shrink-0">
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: primaryColor }} />
              {primaryLabel}
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: secondaryColor }} />
              {secondaryLabel}
            </span>
          </div>
        )}
      </div>

      {series.length === 0 ? (
        <div className="h-44 flex items-center justify-center text-xs text-slate-400">
          No points available for the selected range.
        </div>
      ) : (
        <div className="pt-2">
          <div className="h-44 flex items-end gap-1 sm:gap-1.5 border-b border-[#DCE6FA] pb-1">
            {series.map((item, idx) => {
              const h1 = item.value > 0 ? Math.max(6, Math.round((item.value / maxVal) * 100)) : 2;
              const h2 =
                item.secondaryValue !== undefined
                  ? item.secondaryValue > 0
                    ? Math.max(6, Math.round((item.secondaryValue / maxVal) * 100))
                    : 2
                  : null;
              return (
                <div
                  key={`${item.label}-${idx}`}
                  className="flex-1 min-w-[4px] h-full flex items-end justify-center gap-0.5 group relative"
                  title={
                    item.tooltip ||
                    `${item.label}: ${formatValue(item.value)}${
                      item.secondaryValue !== undefined ? ` / ${formatValue(item.secondaryValue)}` : ''
                    }`
                  }
                >
                  <div
                    className="w-full max-w-[18px] rounded-t-md transition-all"
                    style={{
                      height: `${h1}%`,
                      backgroundColor: item.value > 0 ? primaryColor : '#E2E8F0',
                    }}
                  />
                  {h2 !== null && secondaryColor && (
                    <div
                      className="w-full max-w-[18px] rounded-t-md transition-all"
                      style={{
                        height: `${h2}%`,
                        backgroundColor: (item.secondaryValue || 0) > 0 ? secondaryColor : '#E2E8F0',
                      }}
                    />
                  )}
                </div>
              );
            })}
          </div>
          <div className="flex items-center justify-between gap-1 pt-2 text-[10px] font-medium text-slate-500 tabular-nums">
            {series.map((item, idx) => (
              <span
                key={`lbl-${idx}`}
                className="flex-1 text-center truncate"
              >
                {idx % step === 0 || idx === series.length - 1 ? item.label : ''}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export const AdminAnalyticsPanel: React.FC<AdminAnalyticsPanelProps> = ({
  analytics,
  loading,
  range,
  dateFrom,
  dateTo,
  onChangeRange,
  onChangeDateFrom,
  onChangeDateTo,
  onApplyCustom,
}) => {
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>('');
  const [companyFilterQuery, setCompanyFilterQuery] = useState<string>('');

  const filteredCompanies = useMemo(() => {
    if (!analytics?.companyAnalytics) return [];
    const q = companyFilterQuery.trim().toLowerCase();
    if (!q) return analytics.companyAnalytics;
    return analytics.companyAnalytics.filter(
      (c) => c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q)
    );
  }, [analytics?.companyAnalytics, companyFilterQuery]);

  const activeCompany = useMemo(() => {
    if (!analytics?.companyAnalytics?.length) return null;
    if (selectedCompanyId) {
      const found = analytics.companyAnalytics.find((c) => c.id === selectedCompanyId);
      if (found) return found;
    }
    return analytics.companyAnalytics[0];
  }, [analytics?.companyAnalytics, selectedCompanyId]);

  return (
    <div className="space-y-6">
      {/* Filter Controls */}
      <div className="bg-white rounded-3xl border border-[#DCE6FA] p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-[#101C36] flex items-center gap-2">
              <Calendar className="w-4 h-4 text-[#2457D6]" />
              <span>Platform Performance Analytics</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Real-time operational metrics calculated directly from Cloud SQL records.
            </p>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangeRange(opt.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  range === opt.id
                    ? 'bg-[#101C36] text-white shadow-xs'
                    : 'bg-[#EEF4FF] text-[#101C36] hover:bg-[#DCE6FA]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {range === 'custom' && (
          <div className="flex flex-wrap items-end gap-3 pt-3 border-t border-[#DCE6FA]">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Start Date</label>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => onChangeDateFrom(e.target.value)}
                className="px-3 py-2 bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs text-[#101C36]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">End Date</label>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => onChangeDateTo(e.target.value)}
                className="px-3 py-2 bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs text-[#101C36]"
              />
            </div>
            <button
              type="button"
              onClick={onApplyCustom}
              className="px-4 py-2 bg-[#2457D6] hover:bg-[#1D46B8] text-white text-xs font-bold rounded-xl cursor-pointer"
            >
              Apply Date Range
            </button>
          </div>
        )}
      </div>

      {loading && !analytics ? (
        <div className="bg-white rounded-3xl border border-[#DCE6FA] p-10 text-center text-xs text-slate-500">
          Loading real-time platform analytics...
        </div>
      ) : analytics ? (
        <>
          {/* Period Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5">
            <div className="bg-white rounded-2xl border border-[#DCE6FA] p-4 shadow-xs">
              <span className="text-[11px] font-semibold text-slate-500 block">New Companies</span>
              <span className="text-xl font-bold text-[#101C36] tabular-nums mt-1 block">
                {analytics.summary.newCompanies.toLocaleString()}
              </span>
            </div>
            <div className="bg-white rounded-2xl border border-[#DCE6FA] p-4 shadow-xs">
              <span className="text-[11px] font-semibold text-slate-500 block">New Users</span>
              <span className="text-xl font-bold text-[#2457D6] tabular-nums mt-1 block">
                {analytics.summary.newUsers.toLocaleString()}
              </span>
            </div>
            <div className="bg-white rounded-2xl border border-[#DCE6FA] p-4 shadow-xs">
              <span className="text-[11px] font-semibold text-slate-500 block">Consignments</span>
              <span className="text-xl font-bold text-[#101C36] tabular-nums mt-1 block">
                {analytics.summary.consignmentsCount.toLocaleString()}
              </span>
            </div>
            <div className="bg-white rounded-2xl border border-[#DCE6FA] p-4 shadow-xs">
              <span className="text-[11px] font-semibold text-slate-500 block">Parcels Received</span>
              <span className="text-xl font-bold text-[#2457D6] tabular-nums mt-1 block">
                {analytics.summary.parcelsReceived.toLocaleString()}
              </span>
            </div>
            <div className="bg-white rounded-2xl border border-[#DCE6FA] p-4 shadow-xs">
              <span className="text-[11px] font-semibold text-slate-500 block">Parcels Collected</span>
              <span className="text-xl font-bold text-emerald-700 tabular-nums mt-1 block">
                {analytics.summary.parcelsCollected.toLocaleString()}
              </span>
            </div>
            <div className="bg-white rounded-2xl border border-[#DCE6FA] p-4 shadow-xs">
              <span className="text-[11px] font-semibold text-slate-500 block">Period Revenue</span>
              <span className="text-xl font-bold text-emerald-700 tabular-nums mt-1 block">
                ₦{analytics.summary.subscriptionRevenueNgn.toLocaleString()}
              </span>
            </div>
          </div>

          {/* 6 Data-Driven Charts Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <SimpleBarChartCard
              title="Company Growth"
              subtitle="New transport company registrations over selected period"
              icon={<Building2 className="w-4 h-4 text-[#2457D6]" />}
              series={analytics.charts.companyGrowth.map((p) => ({
                label: p.label,
                value: p.count,
                tooltip: `${p.label}: ${p.count} company(ies)`,
              }))}
              primaryColor="#2457D6"
            />

            <SimpleBarChartCard
              title="User Growth"
              subtitle="New staff and administrator accounts created"
              icon={<Users className="w-4 h-4 text-[#2457D6]" />}
              series={analytics.charts.userGrowth.map((p) => ({
                label: p.label,
                value: p.count,
                tooltip: `${p.label}: ${p.count} user(s)`,
              }))}
              primaryColor="#101C36"
            />

            <SimpleBarChartCard
              title="Daily Consignments"
              subtitle="Waybills created across the selected interval"
              icon={<Package className="w-4 h-4 text-[#FF922E]" />}
              series={analytics.charts.dailyConsignments.map((p) => ({
                label: p.label,
                value: p.consignments,
                tooltip: `${p.label}: ${p.consignments} consignment(s) (${p.parcelsReceived} parcels)`,
              }))}
              primaryColor="#FF922E"
            />

            <SimpleBarChartCard
              title="Monthly Consignments"
              subtitle="6-month platform consignment registration trend"
              icon={<TrendingUp className="w-4 h-4 text-[#2457D6]" />}
              series={analytics.charts.monthlyConsignments.map((p) => ({
                label: p.label,
                value: p.consignments,
                tooltip: `${p.label}: ${p.consignments} consignment(s) (${p.parcelsReceived} parcels)`,
              }))}
              primaryColor="#2457D6"
            />

            <SimpleBarChartCard
              title="Parcels Received vs Collected"
              subtitle="Intake volume compared to verified customer collections"
              icon={<Activity className="w-4 h-4 text-emerald-600" />}
              series={analytics.charts.parcelsReceivedVsCollected.map((p) => ({
                label: p.label,
                value: p.received,
                secondaryValue: p.collected,
                tooltip: `${p.label}: ${p.received} received / ${p.collected} collected`,
              }))}
              primaryColor="#2457D6"
              secondaryColor="#059669"
              primaryLabel="Received"
              secondaryLabel="Collected"
            />

            <SimpleBarChartCard
              title="Subscription Revenue Over Time"
              subtitle="Approved monthly & annual STOQWISE Pro revenue"
              icon={<DollarSign className="w-4 h-4 text-emerald-600" />}
              series={analytics.charts.subscriptionRevenueOverTime.map((p) => ({
                label: p.label,
                value: p.revenueNgn,
                tooltip: `${p.label}: ₦${p.revenueNgn.toLocaleString()} (${p.paymentsCount} payment(s))`,
              }))}
              primaryColor="#059669"
              formatValue={(v) => `₦${v.toLocaleString()}`}
            />
          </div>

          {/* Platform Adoption & Individual Company Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Platform Adoption */}
            <div className="lg:col-span-5 bg-white rounded-3xl border border-[#DCE6FA] p-6 space-y-4 shadow-xs">
              <div>
                <h3 className="text-base font-bold text-[#101C36]">Platform Adoption &amp; Usage</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Companies actively recording operations vs zero-activity accounts in this period.
                </p>
              </div>

              <div className="grid grid-cols-3 gap-3 bg-[#EEF4FF] border border-[#C5D6F5] rounded-2xl p-4 text-center tabular-nums">
                <div>
                  <span className="text-[11px] font-semibold text-slate-600 block">Adoption</span>
                  <span className="text-xl font-bold text-[#2457D6]">{analytics.adoption.adoptionRatePct}%</span>
                </div>
                <div>
                  <span className="text-[11px] font-semibold text-slate-600 block">Active Usage</span>
                  <span className="text-xl font-bold text-emerald-700">{analytics.adoption.activeCount}</span>
                </div>
                <div>
                  <span className="text-[11px] font-semibold text-slate-600 block">Zero Activity</span>
                  <span className="text-xl font-bold text-[#B85908]">{analytics.adoption.zeroActivityCount}</span>
                </div>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <span className="font-bold text-[#101C36] block mb-1">
                    Active Companies ({analytics.adoption.activeCompanies.length})
                  </span>
                  {analytics.adoption.activeCompanies.length === 0 ? (
                    <p className="text-slate-400">No companies recorded activity in this range.</p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {analytics.adoption.activeCompanies.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setSelectedCompanyId(c.id)}
                          className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold hover:bg-emerald-100 cursor-pointer"
                        >
                          {c.name} ({c.code})
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="pt-2 border-t border-[#DCE6FA]">
                  <span className="font-bold text-[#101C36] block mb-1">
                    Zero Activity in Period ({analytics.adoption.zeroActivityCompanies.length})
                  </span>
                  {analytics.adoption.zeroActivityCompanies.length === 0 ? (
                    <p className="text-emerald-700 font-medium">100% of registered companies were active.</p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {analytics.adoption.zeroActivityCompanies.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setSelectedCompanyId(c.id)}
                          className="px-2.5 py-1 rounded-lg bg-[#FFF7ED] border border-[#FDBA74] text-[#9A3412] font-semibold hover:bg-amber-100 cursor-pointer"
                        >
                          {c.name} ({c.code})
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Individual Company Analytics */}
            <div className="lg:col-span-7 bg-white rounded-3xl border border-[#DCE6FA] p-6 space-y-4 shadow-xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-[#101C36]">Individual Company Analytics</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Inspect lifetime and selected-period operational metrics for any company.
                  </p>
                </div>
                <input
                  type="text"
                  value={companyFilterQuery}
                  onChange={(e) => setCompanyFilterQuery(e.target.value)}
                  placeholder="Filter company list..."
                  className="px-3 py-2 bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-xs text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none"
                />
              </div>

              <div>
                <select
                  value={activeCompany?.id || ''}
                  onChange={(e) => setSelectedCompanyId(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm font-semibold text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none"
                >
                  {filteredCompanies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.code}) — {c.subscriptionStatus.toUpperCase()}
                    </option>
                  ))}
                </select>
              </div>

              {activeCompany ? (
                <div className="space-y-4">
                  <div className="p-4 rounded-2xl bg-[#EEF4FF] border border-[#C5D6F5] flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-base font-bold text-[#101C36]">
                        {activeCompany.name}{' '}
                        <span className="font-mono text-xs text-[#2457D6]">({activeCompany.code})</span>
                      </p>
                      <p className="text-xs text-slate-600 tabular-nums mt-0.5">
                        Registered {new Date(activeCompany.registrationDate).toLocaleDateString()} · Last activity{' '}
                        {new Date(activeCompany.lastActivityAt).toLocaleString()}
                      </p>
                    </div>
                    <span className="px-3 py-1 rounded-xl bg-white border border-[#C5D6F5] text-xs font-bold capitalize text-[#101C36]">
                      {activeCompany.subscriptionStatus} · {activeCompany.planName}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 tabular-nums">
                    <div className="p-3.5 rounded-2xl border border-[#DCE6FA]">
                      <span className="text-[11px] text-slate-500 block">Total Consignments</span>
                      <span className="text-lg font-bold text-[#101C36]">{activeCompany.consignmentsCount}</span>
                      <span className="text-[11px] text-[#2457D6] block">
                        +{activeCompany.periodConsignmentsCount} in period
                      </span>
                    </div>
                    <div className="p-3.5 rounded-2xl border border-[#DCE6FA]">
                      <span className="text-[11px] text-slate-500 block">Parcels Received</span>
                      <span className="text-lg font-bold text-[#2457D6]">{activeCompany.parcelsReceived}</span>
                      <span className="text-[11px] text-slate-500 block">
                        +{activeCompany.periodParcelsReceived} in period
                      </span>
                    </div>
                    <div className="p-3.5 rounded-2xl border border-[#DCE6FA]">
                      <span className="text-[11px] text-slate-500 block">Parcels Collected</span>
                      <span className="text-lg font-bold text-emerald-700">{activeCompany.parcelsCollected}</span>
                      <span className="text-[11px] text-slate-500 block">
                        +{activeCompany.periodParcelsCollected} in period
                      </span>
                    </div>
                    <div className="p-3.5 rounded-2xl border border-[#DCE6FA]">
                      <span className="text-[11px] text-slate-500 block">Pending Collections</span>
                      <span className="text-lg font-bold text-[#B85908]">{activeCompany.pendingCollections}</span>
                    </div>
                    <div className="p-3.5 rounded-2xl border border-[#DCE6FA]">
                      <span className="text-[11px] text-slate-500 block">Registered Users</span>
                      <span className="text-lg font-bold text-[#101C36]">{activeCompany.registeredUsers}</span>
                    </div>
                    <div className="p-3.5 rounded-2xl border border-[#DCE6FA]">
                      <span className="text-[11px] text-slate-500 block">Period Usage</span>
                      <span
                        className={`text-sm font-bold mt-1 block ${
                          activeCompany.isActiveInPeriod ? 'text-emerald-700' : 'text-[#B85908]'
                        }`}
                      >
                        {activeCompany.isActiveInPeriod ? 'Active Usage' : 'No Activity'}
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500">No companies match your filter.</p>
              )}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
};
