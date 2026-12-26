import { and, desc, eq, gte, ilike, inArray, lte, or, gt, sql } from 'drizzle-orm';
import { db } from '../../src/db/index.ts';
import {
  branches,
  collections,
  consignments,
  damageReports,
  drivers,
  missingReports,
  vehicles,
} from '../../src/db/schema.ts';
import type { User } from '../../src/types.ts';

export interface StoqwiseToolContext {
  user: User;
  companyName?: string;
}

const LAGOS_TZ = 'Africa/Lagos'; // WAT = UTC+1 (no DST)

function getLagosDateParts(date: Date): { y: number; m: number; d: number; dow: number } {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: LAGOS_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
  });
  const parts = fmt.formatToParts(date);
  const y = Number(parts.find((p) => p.type === 'year')?.value || 2026);
  const m = Number(parts.find((p) => p.type === 'month')?.value || 1);
  const d = Number(parts.find((p) => p.type === 'day')?.value || 1);
  const wd = parts.find((p) => p.type === 'weekday')?.value || 'Mon';
  const dowMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return { y, m, d, dow: dowMap[wd] ?? 1 };
}

function lagosDayStartIso(y: number, m: number, d: number): string {
  // Africa/Lagos is fixed UTC+1 (00:00 WAT = 23:00 UTC previous day)
  const utc = Date.UTC(y, m - 1, d, 0, 0, 0, 0) - 60 * 60 * 1000;
  return new Date(utc).toISOString();
}

function lagosDayEndIso(y: number, m: number, d: number): string {
  const utc = Date.UTC(y, m - 1, d, 23, 59, 59, 999) - 60 * 60 * 1000;
  return new Date(utc).toISOString();
}

function formatYmd(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function resolveDateRange(
  preset?: string,
  customStart?: string,
  customEnd?: string
): { startIso?: string; endIso?: string; label: string } {
  const now = new Date();
  const { y, m, d, dow } = getLagosDateParts(now);

  const p = String(preset || '').trim().toLowerCase();
  if (customStart && /^\d{4}-\d{2}-\d{2}$/.test(customStart)) {
    const [sy, sm, sd] = customStart.split('-').map(Number);
    const endStr = customEnd && /^\d{4}-\d{2}-\d{2}$/.test(customEnd) ? customEnd : customStart;
    const [ey, em, ed] = endStr.split('-').map(Number);
    return {
      startIso: lagosDayStartIso(sy, sm, sd),
      endIso: lagosDayEndIso(ey, em, ed),
      label: customStart === endStr ? customStart : `${customStart} to ${endStr}`,
    };
  }

  if (p === 'today') {
    return {
      startIso: lagosDayStartIso(y, m, d),
      endIso: lagosDayEndIso(y, m, d),
      label: `Today (${formatYmd(y, m, d)}, WAT)`,
    };
  }
  if (p === 'yesterday') {
    const yDate = new Date(Date.UTC(y, m - 1, d - 1));
    const yy = yDate.getUTCFullYear();
    const ym = yDate.getUTCMonth() + 1;
    const yd = yDate.getUTCDate();
    return {
      startIso: lagosDayStartIso(yy, ym, yd),
      endIso: lagosDayEndIso(yy, ym, yd),
      label: `Yesterday (${formatYmd(yy, ym, yd)}, WAT)`,
    };
  }
  if (p === 'this_week') {
    // Monday as start of business week in Nigeria
    const offset = dow === 0 ? 6 : dow - 1;
    const sDate = new Date(Date.UTC(y, m - 1, d - offset));
    const sy = sDate.getUTCFullYear();
    const sm = sDate.getUTCMonth() + 1;
    const sd = sDate.getUTCDate();
    return {
      startIso: lagosDayStartIso(sy, sm, sd),
      endIso: lagosDayEndIso(y, m, d),
      label: `This week (${formatYmd(sy, sm, sd)} to ${formatYmd(y, m, d)}, WAT)`,
    };
  }
  if (p === 'last_week') {
    const offset = dow === 0 ? 6 : dow - 1;
    const sDate = new Date(Date.UTC(y, m - 1, d - offset - 7));
    const eDate = new Date(Date.UTC(y, m - 1, d - offset - 1));
    return {
      startIso: lagosDayStartIso(sDate.getUTCFullYear(), sDate.getUTCMonth() + 1, sDate.getUTCDate()),
      endIso: lagosDayEndIso(eDate.getUTCFullYear(), eDate.getUTCMonth() + 1, eDate.getUTCDate()),
      label: `Last week (${formatYmd(sDate.getUTCFullYear(), sDate.getUTCMonth() + 1, sDate.getUTCDate())} to ${formatYmd(eDate.getUTCFullYear(), eDate.getUTCMonth() + 1, eDate.getUTCDate())}, WAT)`,
    };
  }
  if (p === 'this_month') {
    return {
      startIso: lagosDayStartIso(y, m, 1),
      endIso: lagosDayEndIso(y, m, d),
      label: `This month (${formatYmd(y, m, 1)} to ${formatYmd(y, m, d)}, WAT)`,
    };
  }
  if (p === 'last_month') {
    const sDate = new Date(Date.UTC(y, m - 2, 1));
    const eDate = new Date(Date.UTC(y, m - 1, 0));
    return {
      startIso: lagosDayStartIso(sDate.getUTCFullYear(), sDate.getUTCMonth() + 1, sDate.getUTCDate()),
      endIso: lagosDayEndIso(eDate.getUTCFullYear(), eDate.getUTCMonth() + 1, eDate.getUTCDate()),
      label: `Last month (${formatYmd(sDate.getUTCFullYear(), sDate.getUTCMonth() + 1, sDate.getUTCDate())} to ${formatYmd(eDate.getUTCFullYear(), eDate.getUTCMonth() + 1, eDate.getUTCDate())}, WAT)`,
    };
  }
  if (p === 'last_7_days') {
    const sDate = new Date(Date.UTC(y, m - 1, d - 6));
    return {
      startIso: lagosDayStartIso(sDate.getUTCFullYear(), sDate.getUTCMonth() + 1, sDate.getUTCDate()),
      endIso: lagosDayEndIso(y, m, d),
      label: `Last 7 days (${formatYmd(sDate.getUTCFullYear(), sDate.getUTCMonth() + 1, sDate.getUTCDate())} to ${formatYmd(y, m, d)}, WAT)`,
    };
  }
  if (p === 'last_30_days') {
    const sDate = new Date(Date.UTC(y, m - 1, d - 29));
    return {
      startIso: lagosDayStartIso(sDate.getUTCFullYear(), sDate.getUTCMonth() + 1, sDate.getUTCDate()),
      endIso: lagosDayEndIso(y, m, d),
      label: `Last 30 days (${formatYmd(sDate.getUTCFullYear(), sDate.getUTCMonth() + 1, sDate.getUTCDate())} to ${formatYmd(y, m, d)}, WAT)`,
    };
  }

  return { label: 'All time' };
}

function canViewFinancials(user: User): boolean {
  return (
    user.role === 'admin' ||
    user.role === 'manager' ||
    Boolean(user.permissions?.canViewReports)
  );
}

function getRestrictedBranchId(user: User): string | null {
  if (user.role === 'admin' || user.permissions?.canAccessAllBranches) {
    return null;
  }
  return user.branchId || null;
}

function buildBranchScopeConsignmentClause(user: User) {
  const restricted = getRestrictedBranchId(user);
  if (!restricted) return undefined;
  return or(
    eq(consignments.branchId, restricted),
    eq(consignments.originBranchId, restricted),
    eq(consignments.destinationBranchId, restricted)
  );
}

function buildBranchScopeSimpleClause(column: any, user: User) {
  const restricted = getRestrictedBranchId(user);
  if (!restricted) return undefined;
  return eq(column, restricted);
}

function formatShortDate(iso?: string | null): string | null {
  if (!iso) return null;
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString('en-NG', {
    timeZone: LAGOS_TZ,
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function clampLimit(val: unknown, fallback = 15, max = 35): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(max, Math.max(1, Math.round(n)));
}

function sanitizeSearchPattern(raw: unknown): string | null {
  const s = String(raw || '').trim().slice(0, 80);
  if (!s) return null;
  // Escape LIKE wildcards so user queries match literal characters safely
  return `%${s.replace(/[%_\\]/g, '\\$&')}%`;
}

/**
 * STRICTLY READ-ONLY tool declarations exposed to the AI Assistant.
 * Intentionally contains ZERO create, register, edit, collect, payment, or delete actions.
 */
export const STOQWISE_READ_ONLY_TOOL_DECLARATIONS = [
  {
    type: 'function' as const,
    name: 'get_business_summary',
    description:
      'Get read-only summary statistics from the logged-in user\'s STOQWISE database (waybills registered, parcels received, parcels collected, uncollected waybills, unique customers waiting, goods currently in store, damaged/missing counts, and financial totals if permitted). Use for questions like "Give me a summary of my business activities this week", "How many goods are currently in my store?", "How many parcels did I receive today?", or "How many waybills did I register this month?".',
    parameters: {
      type: 'object',
      properties: {
        datePreset: {
          type: 'string',
          enum: [
            'today',
            'yesterday',
            'this_week',
            'last_week',
            'this_month',
            'last_month',
            'last_7_days',
            'last_30_days',
            'all_time',
          ],
          description: 'Business period in Africa/Lagos (WAT) timezone.',
        },
        startDate: {
          type: 'string',
          description: 'Optional custom start date YYYY-MM-DD (WAT).',
        },
        endDate: {
          type: 'string',
          description: 'Optional custom end date YYYY-MM-DD (WAT).',
        },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'search_waybills',
    description:
      'Search and list actual read-only waybill and parcel records from the logged-in user\'s authorized STOQWISE database. Returns exact matching total count, unique customer count, and detailed waybill records (code, sender, receiver, phone, description, quantities, remainingCount, status, driver, vehicle, branch, dates, payment status). Use for questions about uncollected waybills, finding a customer\'s waybill, records from yesterday/this week/month, who brought a parcel, or listing details from a previous question.',
    parameters: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          enum: ['all', 'uncollected', 'in_storage', 'partially_collected', 'collected', 'in_transit', 'damaged'],
          description: 'Filter by collection/parcel status. Use "uncollected" for any waybill with remaining parcels > 0.',
        },
        datePreset: {
          type: 'string',
          enum: [
            'today',
            'yesterday',
            'this_week',
            'last_week',
            'this_month',
            'last_month',
            'last_7_days',
            'last_30_days',
            'all_time',
          ],
          description: 'Optional date filter in Africa/Lagos (WAT).',
        },
        dateField: {
          type: 'string',
          enum: ['received_at', 'created_at'],
          description: 'Which timestamp to filter by (default received_at).',
        },
        startDate: { type: 'string', description: 'Optional custom start date YYYY-MM-DD (WAT).' },
        endDate: { type: 'string', description: 'Optional custom end date YYYY-MM-DD (WAT).' },
        query: {
          type: 'string',
          description: 'Optional text to search waybill code, sender/receiver name or phone, description, driver name/phone, vehicle plate, or city.',
        },
        branchName: {
          type: 'string',
          description: 'Optional branch name filter (only within user\'s authorized branches).',
        },
        limit: {
          type: 'integer',
          description: 'Max detailed records to return (default 15, max 35). Total count is always accurate.',
        },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'get_collections',
    description:
      'Retrieve actual read-only collection / customer pickup records from the logged-in user\'s STOQWISE database. Returns total collection events, total parcels collected, and individual pickup details (waybill code, collector name/phone, quantity collected, remaining after, staff handler, timestamp, and payment amounts if permitted).',
    parameters: {
      type: 'object',
      properties: {
        datePreset: {
          type: 'string',
          enum: [
            'today',
            'yesterday',
            'this_week',
            'last_week',
            'this_month',
            'last_month',
            'last_7_days',
            'last_30_days',
            'all_time',
          ],
        },
        startDate: { type: 'string', description: 'Optional YYYY-MM-DD.' },
        endDate: { type: 'string', description: 'Optional YYYY-MM-DD.' },
        query: {
          type: 'string',
          description: 'Optional waybill code, collector name, or collector phone.',
        },
        limit: { type: 'integer', description: 'Max detailed records (default 15, max 35).' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'lookup_driver_or_vehicle',
    description:
      'Look up read-only drivers, vehicles, and which driver/vehicle carried a specific parcel or waybill in the user\'s STOQWISE company.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Driver name, phone, vehicle plate number, or waybill code.',
        },
        limit: { type: 'integer', description: 'Max results (default 15, max 30).' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'get_branches_and_store_stats',
    description:
      'List authorized branches in the user\'s STOQWISE company along with live uncollected waybill and remaining parcel counts per branch.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function' as const,
    name: 'get_damage_and_missing_reports',
    description:
      'Retrieve read-only damaged parcel reports and missing parcel investigation reports for the logged-in user\'s authorized company/branch.',
    parameters: {
      type: 'object',
      properties: {
        datePreset: {
          type: 'string',
          enum: [
            'today',
            'yesterday',
            'this_week',
            'last_week',
            'this_month',
            'last_month',
            'last_7_days',
            'last_30_days',
            'all_time',
          ],
        },
        limit: { type: 'integer', description: 'Max records per report type (default 15, max 25).' },
      },
    },
  },
];

async function loadBranchNameMap(companyId: string): Promise<Map<string, string>> {
  const rows = await db
    .select({ id: branches.id, name: branches.name, code: branches.code })
    .from(branches)
    .where(eq(branches.companyId, companyId));
  const map = new Map<string, string>();
  for (const r of rows) {
    map.set(r.id, r.name || r.code);
  }
  return map;
}

async function execGetBusinessSummary(
  args: Record<string, unknown>,
  ctx: StoqwiseToolContext
) {
  const { user } = ctx;
  const range = resolveDateRange(
    args.datePreset as string | undefined,
    args.startDate as string | undefined,
    args.endDate as string | undefined
  );
  const restrictedBranch = getRestrictedBranchId(user);
  const branchClause = buildBranchScopeConsignmentClause(user);
  const financialAllowed = canViewFinancials(user);

  // 1. Period consignments
  const consConditions: any[] = [eq(consignments.companyId, user.companyId)];
  if (branchClause) consConditions.push(branchClause);
  if (range.startIso) consConditions.push(gte(consignments.receivedAt, range.startIso));
  if (range.endIso) consConditions.push(lte(consignments.receivedAt, range.endIso));

  const periodCons = await db
    .select({
      parcelCount: consignments.parcelCount,
      collectedCount: consignments.collectedCount,
      remainingCount: consignments.remainingCount,
      status: consignments.status,
      isDamaged: consignments.isDamaged,
      receiverName: consignments.receiverName,
      receiverPhone: consignments.receiverPhone,
      waybillPrice: consignments.waybillPrice,
      waybillPaymentStatus: consignments.waybillPaymentStatus,
      storekeepingPrice: consignments.storekeepingPrice,
      storekeepingPaymentStatus: consignments.storekeepingPaymentStatus,
    })
    .from(consignments)
    .where(and(...consConditions));

  let parcelsReceived = 0;
  let uncollectedWaybillsInPeriod = 0;
  let parcelsUncollectedInPeriod = 0;
  let damagedInPeriod = 0;
  let waybillPaidAmount = 0;
  let storekeepingPaidAmount = 0;
  const uncollectedCustomers = new Set<string>();

  for (const row of periodCons) {
    parcelsReceived += Number(row.parcelCount || 0);
    if (row.isDamaged || row.status === 'damaged') damagedInPeriod++;
    if (Number(row.remainingCount || 0) > 0) {
      uncollectedWaybillsInPeriod++;
      parcelsUncollectedInPeriod += Number(row.remainingCount || 0);
      const key = (row.receiverPhone || row.receiverName || '').trim().toLowerCase();
      if (key) uncollectedCustomers.add(key);
    }
    if (financialAllowed) {
      if (row.waybillPaymentStatus === 'paid' && row.waybillPrice) {
        waybillPaidAmount += Number(row.waybillPrice);
      }
      if (row.storekeepingPaymentStatus === 'paid' && row.storekeepingPrice) {
        storekeepingPaidAmount += Number(row.storekeepingPrice);
      }
    }
  }

  // 2. Period collections
  const colConditions: any[] = [eq(collections.companyId, user.companyId)];
  const colBranch = buildBranchScopeSimpleClause(collections.branchId, user);
  if (colBranch) colConditions.push(colBranch);
  if (range.startIso) colConditions.push(gte(collections.timestamp, range.startIso));
  if (range.endIso) colConditions.push(lte(collections.timestamp, range.endIso));

  const [colAgg] = await db
    .select({
      eventCount: sql<number>`count(*)::int`,
      parcelsCollected: sql<number>`coalesce(sum(${collections.quantityCollected}), 0)::int`,
      waybillCollectedNgn: sql<number>`coalesce(sum(${collections.waybillAmountPaid}), 0)::float8`,
      storekeepingCollectedNgn: sql<number>`coalesce(sum(${collections.storekeepingAmountPaid}), 0)::float8`,
    })
    .from(collections)
    .where(and(...colConditions));

  // 3. Current live inventory in store right now (independent of datePreset)
  const storeConditions: any[] = [
    eq(consignments.companyId, user.companyId),
    gt(consignments.remainingCount, 0),
  ];
  if (branchClause) storeConditions.push(branchClause);

  const [storeAgg] = await db
    .select({
      uncollectedWaybillsNow: sql<number>`count(*)::int`,
      parcelsInStoreNow: sql<number>`coalesce(sum(${consignments.remainingCount}), 0)::int`,
    })
    .from(consignments)
    .where(and(...storeConditions));

  // 4. Open missing reports
  const missConditions: any[] = [
    eq(missingReports.companyId, user.companyId),
    eq(missingReports.investigationStatus, 'investigating'),
  ];
  const missBranch = buildBranchScopeSimpleClause(missingReports.branchId, user);
  if (missBranch) missConditions.push(missBranch);
  const [missAgg] = await db
    .select({ openCount: sql<number>`count(*)::int` })
    .from(missingReports)
    .where(and(...missConditions));

  const result: Record<string, unknown> = {
    company: ctx.companyName || 'Your STOQWISE company',
    scope: restrictedBranch ? 'Assigned branch only' : 'All company branches',
    period: range.label,
    timezone: LAGOS_TZ,
    periodStats: {
      waybillsRegistered: periodCons.length,
      parcelsReceived,
      uncollectedWaybillsFromPeriod: uncollectedWaybillsInPeriod,
      uncollectedParcelsFromPeriod: parcelsUncollectedInPeriod,
      uniqueCustomersWithUncollectedInPeriod: uncollectedCustomers.size,
      damagedWaybillsInPeriod: damagedInPeriod,
      collectionEventsInPeriod: colAgg?.eventCount ?? 0,
      parcelsCollectedInPeriod: colAgg?.parcelsCollected ?? 0,
    },
    currentLiveInventory: {
      totalUncollectedWaybillsNow: storeAgg?.uncollectedWaybillsNow ?? 0,
      totalParcelsInStoreNow: storeAgg?.parcelsInStoreNow ?? 0,
      openMissingParcelInvestigations: missAgg?.openCount ?? 0,
    },
  };

  if (financialAllowed) {
    result.financialSummaryNgn = {
      waybillPaymentsMarkedPaidInPeriod: Math.round(waybillPaidAmount),
      storekeepingPaymentsMarkedPaidInPeriod: Math.round(storekeepingPaidAmount),
      waybillCollectedAtPickupInPeriod: Math.round(Number(colAgg?.waybillCollectedNgn || 0)),
      storekeepingCollectedAtPickupInPeriod: Math.round(Number(colAgg?.storekeepingCollectedNgn || 0)),
    };
  } else {
    result.financialSummaryNote =
      'Financial totals are restricted because this employee account does not have reporting permission.';
  }

  return result;
}

async function execSearchWaybills(
  args: Record<string, unknown>,
  ctx: StoqwiseToolContext
) {
  const { user } = ctx;
  const limit = clampLimit(args.limit, 15, 35);
  const range = resolveDateRange(
    args.datePreset as string | undefined,
    args.startDate as string | undefined,
    args.endDate as string | undefined
  );
  const dateCol = args.dateField === 'created_at' ? consignments.createdAt : consignments.receivedAt;
  const financialAllowed = canViewFinancials(user);

  const conditions: any[] = [eq(consignments.companyId, user.companyId)];
  const branchClause = buildBranchScopeConsignmentClause(user);
  if (branchClause) conditions.push(branchClause);

  if (range.startIso) conditions.push(gte(dateCol, range.startIso));
  if (range.endIso) conditions.push(lte(dateCol, range.endIso));

  const statusFilter = String(args.status || 'all').toLowerCase();
  if (statusFilter === 'uncollected') {
    conditions.push(gt(consignments.remainingCount, 0));
  } else if (statusFilter === 'collected') {
    conditions.push(eq(consignments.status, 'collected'));
  } else if (statusFilter === 'partially_collected') {
    conditions.push(eq(consignments.status, 'partially_collected'));
  } else if (statusFilter === 'in_storage') {
    conditions.push(eq(consignments.status, 'in_storage'));
  } else if (statusFilter === 'in_transit') {
    conditions.push(eq(consignments.status, 'in_transit'));
  } else if (statusFilter === 'damaged') {
    conditions.push(or(eq(consignments.isDamaged, true), eq(consignments.status, 'damaged')));
  }

  const branchNameMap = await loadBranchNameMap(user.companyId);

  if (typeof args.branchName === 'string' && args.branchName.trim()) {
    const target = args.branchName.trim().toLowerCase();
    const matchedIds: string[] = [];
    for (const [id, name] of branchNameMap.entries()) {
      if (name.toLowerCase().includes(target)) matchedIds.push(id);
    }
    if (matchedIds.length === 0) {
      return {
        period: range.label,
        totalMatchingWaybills: 0,
        uniqueCustomersCount: 0,
        note: `No branch matching "${args.branchName.trim()}" was found in your company.`,
        waybills: [],
      };
    }
    conditions.push(
      or(
        inArray(consignments.branchId, matchedIds),
        inArray(consignments.destinationBranchId, matchedIds),
        inArray(consignments.originBranchId, matchedIds)
      )
    );
  }

  const pattern = sanitizeSearchPattern(args.query);
  if (pattern) {
    conditions.push(
      or(
        ilike(consignments.code, pattern),
        ilike(consignments.senderName, pattern),
        ilike(consignments.senderPhone, pattern),
        ilike(consignments.receiverName, pattern),
        ilike(consignments.receiverPhone, pattern),
        ilike(consignments.description, pattern),
        ilike(consignments.driverName, pattern),
        ilike(consignments.driverPhone, pattern),
        ilike(consignments.vehicleNumber, pattern),
        ilike(consignments.fromCity, pattern),
        ilike(consignments.toCity, pattern)
      )
    );
  }

  const allMatches = await db
    .select({
      id: consignments.id,
      receiverName: consignments.receiverName,
      receiverPhone: consignments.receiverPhone,
      parcelCount: consignments.parcelCount,
      remainingCount: consignments.remainingCount,
    })
    .from(consignments)
    .where(and(...conditions));

  const uniqueCustomers = new Set<string>();
  let totalParcels = 0;
  let totalRemaining = 0;
  for (const row of allMatches) {
    totalParcels += Number(row.parcelCount || 0);
    totalRemaining += Number(row.remainingCount || 0);
    const key = (row.receiverPhone || row.receiverName || '').trim().toLowerCase();
    if (key) uniqueCustomers.add(key);
  }

  const rows = await db
    .select({
      code: consignments.code,
      senderName: consignments.senderName,
      senderPhone: consignments.senderPhone,
      receiverName: consignments.receiverName,
      receiverPhone: consignments.receiverPhone,
      fromCity: consignments.fromCity,
      toCity: consignments.toCity,
      description: consignments.description,
      parcelCount: consignments.parcelCount,
      collectedCount: consignments.collectedCount,
      remainingCount: consignments.remainingCount,
      status: consignments.status,
      storageLocation: consignments.storageLocation,
      isDamaged: consignments.isDamaged,
      driverName: consignments.driverName,
      driverPhone: consignments.driverPhone,
      vehicleNumber: consignments.vehicleNumber,
      branchId: consignments.branchId,
      destinationBranchId: consignments.destinationBranchId,
      registeredByName: consignments.registeredByName,
      receivedAt: consignments.receivedAt,
      arrivalConfirmedAt: consignments.arrivalConfirmedAt,
      waybillPaymentStatus: consignments.waybillPaymentStatus,
      waybillPrice: consignments.waybillPrice,
      storekeepingPaymentStatus: consignments.storekeepingPaymentStatus,
      storekeepingPrice: consignments.storekeepingPrice,
    })
    .from(consignments)
    .where(and(...conditions))
    .orderBy(desc(consignments.receivedAt))
    .limit(limit);

  return {
    period: range.label,
    statusFilter,
    totalMatchingWaybills: allMatches.length,
    totalParcels,
    totalRemainingParcels: totalRemaining,
    uniqueCustomersCount: uniqueCustomers.size,
    showingCount: rows.length,
    truncated: allMatches.length > rows.length,
    waybills: rows.map((r) => ({
      waybillCode: r.code,
      status: r.status,
      senderName: r.senderName || '—',
      senderPhone: r.senderPhone || '—',
      receiverName: r.receiverName || '—',
      receiverPhone: r.receiverPhone || '—',
      route: `${r.fromCity || '—'} → ${r.toCity || '—'}`,
      description: r.description,
      parcelCount: r.parcelCount,
      collectedCount: r.collectedCount,
      remainingCount: r.remainingCount,
      storageLocation: r.storageLocation,
      isDamaged: r.isDamaged,
      driverName: r.driverName || '—',
      driverPhone: r.driverPhone || '—',
      vehicleNumber: r.vehicleNumber || '—',
      branch:
        branchNameMap.get(r.destinationBranchId || r.branchId || '') ||
        branchNameMap.get(r.branchId || '') ||
        '—',
      registeredBy: r.registeredByName,
      receivedAt: formatShortDate(r.receivedAt),
      arrivalConfirmedAt: formatShortDate(r.arrivalConfirmedAt),
      waybillPaymentStatus: r.waybillPaymentStatus || 'unmarked',
      ...(financialAllowed
        ? {
            waybillPriceNgn: r.waybillPrice ?? null,
            storekeepingPaymentStatus: r.storekeepingPaymentStatus || 'unmarked',
            storekeepingPriceNgn: r.storekeepingPrice ?? null,
          }
        : {}),
    })),
  };
}

async function execGetCollections(
  args: Record<string, unknown>,
  ctx: StoqwiseToolContext
) {
  const { user } = ctx;
  const limit = clampLimit(args.limit, 15, 35);
  const range = resolveDateRange(
    args.datePreset as string | undefined,
    args.startDate as string | undefined,
    args.endDate as string | undefined
  );
  const financialAllowed = canViewFinancials(user);

  const conditions: any[] = [eq(collections.companyId, user.companyId)];
  const branchClause = buildBranchScopeSimpleClause(collections.branchId, user);
  if (branchClause) conditions.push(branchClause);
  if (range.startIso) conditions.push(gte(collections.timestamp, range.startIso));
  if (range.endIso) conditions.push(lte(collections.timestamp, range.endIso));

  const pattern = sanitizeSearchPattern(args.query);
  if (pattern) {
    conditions.push(
      or(
        ilike(collections.consignmentCode, pattern),
        ilike(collections.collectorName, pattern),
        ilike(collections.collectorPhone, pattern)
      )
    );
  }

  const [agg] = await db
    .select({
      totalEvents: sql<number>`count(*)::int`,
      totalParcelsCollected: sql<number>`coalesce(sum(${collections.quantityCollected}), 0)::int`,
      totalWaybillPaidNgn: sql<number>`coalesce(sum(${collections.waybillAmountPaid}), 0)::float8`,
      totalStorekeepingPaidNgn: sql<number>`coalesce(sum(${collections.storekeepingAmountPaid}), 0)::float8`,
    })
    .from(collections)
    .where(and(...conditions));

  const rows = await db
    .select()
    .from(collections)
    .where(and(...conditions))
    .orderBy(desc(collections.timestamp))
    .limit(limit);

  const branchNameMap = await loadBranchNameMap(user.companyId);

  return {
    period: range.label,
    totalCollectionEvents: agg?.totalEvents ?? 0,
    totalParcelsCollected: agg?.totalParcelsCollected ?? 0,
    ...(financialAllowed
      ? {
          totalWaybillPaidNgn: Math.round(Number(agg?.totalWaybillPaidNgn || 0)),
          totalStorekeepingPaidNgn: Math.round(Number(agg?.totalStorekeepingPaidNgn || 0)),
        }
      : { financialSummaryNote: 'Payment amounts are hidden (reporting permission required).' }),
    showingCount: rows.length,
    truncated: (agg?.totalEvents ?? 0) > rows.length,
    collections: rows.map((r) => ({
      waybillCode: r.consignmentCode,
      quantityCollected: r.quantityCollected,
      remainingAfter: r.remainingAfter,
      collectorName: r.collectorName || '—',
      collectorPhone: r.collectorPhone || '—',
      collectorIdType: r.collectorIdType || '—',
      handledBy: r.collectedByName,
      branch: branchNameMap.get(r.branchId || '') || '—',
      collectedAt: formatShortDate(r.timestamp),
      notes: r.notes || undefined,
      ...(financialAllowed
        ? {
            waybillAmountPaidNgn: r.waybillAmountPaid ?? null,
            storekeepingAmountPaidNgn: r.storekeepingAmountPaid ?? null,
          }
        : {}),
    })),
  };
}

async function execLookupDriverOrVehicle(
  args: Record<string, unknown>,
  ctx: StoqwiseToolContext
) {
  const { user } = ctx;
  const limit = clampLimit(args.limit, 15, 30);
  const pattern = sanitizeSearchPattern(args.query);

  const driverConds: any[] = [eq(drivers.companyId, user.companyId)];
  if (pattern) {
    driverConds.push(
      or(
        ilike(drivers.fullName, pattern),
        ilike(drivers.phoneNumber, pattern),
        ilike(drivers.motorNumber, pattern)
      )
    );
  }
  const matchedDrivers = await db
    .select()
    .from(drivers)
    .where(and(...driverConds))
    .orderBy(desc(drivers.createdAt))
    .limit(limit);

  const vehicleConds: any[] = [eq(vehicles.companyId, user.companyId)];
  if (pattern) {
    vehicleConds.push(
      or(ilike(vehicles.vehicleNumber, pattern), ilike(vehicles.vehicleType, pattern))
    );
  }
  const matchedVehicles = await db
    .select()
    .from(vehicles)
    .where(and(...vehicleConds))
    .orderBy(desc(vehicles.createdAt))
    .limit(limit);

  // Also check consignments directly in case the user asked "Which driver brought parcel X?"
  const consConds: any[] = [eq(consignments.companyId, user.companyId)];
  const branchClause = buildBranchScopeConsignmentClause(user);
  if (branchClause) consConds.push(branchClause);
  if (pattern) {
    consConds.push(
      or(
        ilike(consignments.code, pattern),
        ilike(consignments.driverName, pattern),
        ilike(consignments.driverPhone, pattern),
        ilike(consignments.vehicleNumber, pattern),
        ilike(consignments.receiverName, pattern),
        ilike(consignments.description, pattern)
      )
    );
  }
  const matchedParcels = await db
    .select({
      code: consignments.code,
      description: consignments.description,
      receiverName: consignments.receiverName,
      driverName: consignments.driverName,
      driverPhone: consignments.driverPhone,
      vehicleNumber: consignments.vehicleNumber,
      fromCity: consignments.fromCity,
      toCity: consignments.toCity,
      status: consignments.status,
      receivedAt: consignments.receivedAt,
    })
    .from(consignments)
    .where(and(...consConds))
    .orderBy(desc(consignments.receivedAt))
    .limit(limit);

  return {
    drivers: matchedDrivers.map((d) => ({
      fullName: d.fullName,
      phoneNumber: d.phoneNumber || '—',
      motorNumber: d.motorNumber || '—',
      licenseNumber: d.licenseNumber || '—',
    })),
    vehicles: matchedVehicles.map((v) => ({
      vehicleNumber: v.vehicleNumber,
      vehicleType: v.vehicleType,
    })),
    matchingParcels: matchedParcels.map((p) => ({
      waybillCode: p.code,
      description: p.description,
      receiverName: p.receiverName || '—',
      driverName: p.driverName || 'Not recorded',
      driverPhone: p.driverPhone || '—',
      vehicleNumber: p.vehicleNumber || '—',
      route: `${p.fromCity || '—'} → ${p.toCity || '—'}`,
      status: p.status,
      receivedAt: formatShortDate(p.receivedAt),
    })),
  };
}

async function execGetBranchesAndStoreStats(ctx: StoqwiseToolContext) {
  const { user } = ctx;
  const restricted = getRestrictedBranchId(user);
  const branchConds: any[] = [eq(branches.companyId, user.companyId)];
  if (restricted) branchConds.push(eq(branches.id, restricted));

  const branchRows = await db.select().from(branches).where(and(...branchConds));

  const consConds: any[] = [
    eq(consignments.companyId, user.companyId),
    gt(consignments.remainingCount, 0),
  ];
  const branchClause = buildBranchScopeConsignmentClause(user);
  if (branchClause) consConds.push(branchClause);

  const inStoreRows = await db
    .select({
      branchId: consignments.branchId,
      destinationBranchId: consignments.destinationBranchId,
      remainingCount: consignments.remainingCount,
    })
    .from(consignments)
    .where(and(...consConds));

  const statsByBranch = new Map<string, { waybills: number; parcels: number }>();
  for (const row of inStoreRows) {
    const key = row.destinationBranchId || row.branchId || 'unassigned';
    const cur = statsByBranch.get(key) || { waybills: 0, parcels: 0 };
    cur.waybills += 1;
    cur.parcels += Number(row.remainingCount || 0);
    statsByBranch.set(key, cur);
  }

  return {
    scope: restricted ? 'Assigned branch only' : 'All company branches',
    branchCount: branchRows.length,
    branches: branchRows.map((b) => {
      const s = statsByBranch.get(b.id) || { waybills: 0, parcels: 0 };
      return {
        name: b.name,
        code: b.code,
        state: b.state,
        phone: b.phone || '—',
        address: b.address || '—',
        isHeadquarters: b.isHeadquarters,
        status: b.status,
        uncollectedWaybills: s.waybills,
        parcelsInStore: s.parcels,
      };
    }),
  };
}

async function execGetDamageAndMissingReports(
  args: Record<string, unknown>,
  ctx: StoqwiseToolContext
) {
  const { user } = ctx;
  const limit = clampLimit(args.limit, 15, 25);
  const range = resolveDateRange(args.datePreset as string | undefined);

  const dmgConds: any[] = [eq(damageReports.companyId, user.companyId)];
  const dmgBranch = buildBranchScopeSimpleClause(damageReports.branchId, user);
  if (dmgBranch) dmgConds.push(dmgBranch);
  if (range.startIso) dmgConds.push(gte(damageReports.timestamp, range.startIso));
  if (range.endIso) dmgConds.push(lte(damageReports.timestamp, range.endIso));

  const dmgRows = await db
    .select({
      consignmentCode: damageReports.consignmentCode,
      description: damageReports.description,
      severity: damageReports.severity,
      reportedByName: damageReports.reportedByName,
      timestamp: damageReports.timestamp,
    })
    .from(damageReports)
    .where(and(...dmgConds))
    .orderBy(desc(damageReports.timestamp))
    .limit(limit);

  const missConds: any[] = [eq(missingReports.companyId, user.companyId)];
  const missBranch = buildBranchScopeSimpleClause(missingReports.branchId, user);
  if (missBranch) missConds.push(missBranch);
  if (range.startIso) missConds.push(gte(missingReports.reportedAt, range.startIso));
  if (range.endIso) missConds.push(lte(missingReports.reportedAt, range.endIso));

  const missRows = await db
    .select({
      consignmentCode: missingReports.consignmentCode,
      missingCount: missingReports.missingCount,
      lastKnownLocation: missingReports.lastKnownLocation,
      investigationStatus: missingReports.investigationStatus,
      reportedByName: missingReports.reportedByName,
      notes: missingReports.notes,
      reportedAt: missingReports.reportedAt,
    })
    .from(missingReports)
    .where(and(...missConds))
    .orderBy(desc(missingReports.reportedAt))
    .limit(limit);

  return {
    period: range.label,
    damageReportsCount: dmgRows.length,
    damageReports: dmgRows.map((d) => ({
      ...d,
      reportedAt: formatShortDate(d.timestamp),
    })),
    missingReportsCount: missRows.length,
    missingReports: missRows.map((m) => ({
      ...m,
      reportedAt: formatShortDate(m.reportedAt),
    })),
  };
}

export async function executeStoqwiseReadOnlyTool(
  toolName: string,
  rawArgs: unknown,
  ctx: StoqwiseToolContext
): Promise<Record<string, unknown>> {
  const args = rawArgs && typeof rawArgs === 'object' ? (rawArgs as Record<string, unknown>) : {};
  try {
    switch (toolName) {
      case 'get_business_summary':
        return await execGetBusinessSummary(args, ctx);
      case 'search_waybills':
        return await execSearchWaybills(args, ctx);
      case 'get_collections':
        return await execGetCollections(args, ctx);
      case 'lookup_driver_or_vehicle':
        return await execLookupDriverOrVehicle(args, ctx);
      case 'get_branches_and_store_stats':
        return await execGetBranchesAndStoreStats(ctx);
      case 'get_damage_and_missing_reports':
        return await execGetDamageAndMissingReports(args, ctx);
      default:
        return {
          error: `Unsupported read-only tool "${toolName}". The AI Assistant cannot register, modify, collect, or delete business records.`,
        };
    }
  } catch (err) {
    console.error(`[STOQWISE AI Tool] ${toolName} failed:`, err);
    return {
      error: 'Unable to retrieve the requested STOQWISE records right now. Please try again.',
    };
  }
}
