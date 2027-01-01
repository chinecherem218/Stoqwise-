import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { eq, and, ne, desc, asc, or, ilike, inArray, sql } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import { smsGateAppEngine } from './smsGateAppEngine.ts';
import {
  companies,
  users,
  departments,
  branches,
  drivers,
  vehicles,
  consignments,
  collections,
  damageReports,
  missingReports,
  auditLogs,
  dailySummaries,
  deletedWaybillCodes,
  policyAcceptances,
  emailVerifications,
  platformSettings,
  pricingHistory,
  adminSessions,
  adminActivityLogs,
  inAppNotifications,
  notificationReads,
  notificationDeletions,
  subscriptionPayments,
  referrers,
  referralCommissions,
} from '../src/db/schema.ts';
import {
  BillingCycle,
  Company,
  CompanySubscriptionInfo,
  PaymentReceivingDetails,
  PricingApplyMode,
  PricingHistoryRecord,
  SubscriptionPayment,
  SubscriptionStatus,
  SubscriptionTier,
  STOQWISE_PLAN_CONFIG,
  normalizeSubscriptionTier,
  TrialApplyScope,
  InAppNotification,
  Referrer,
  ReferralCommission,
  AdminActivityLog,
  User,
  Department,
  Branch,
  Driver,
  Vehicle,
  Consignment,
  CollectionRecord,
  DamageReport,
  MissingParcelReport,
  AuditLog,
  ParcelStatus,
  UserRole,
  UserPermissions,
  PolicyAcceptanceRecord,
  CURRENT_POLICY_VERSIONS,
} from '../src/types.ts';
import { generateConsignmentCode, isValidVehicleNumber, generateCompanyCode } from './codeGenerator.ts';
import {
  isPlaceholderAddress,
  isValidPhoneNumberInput,
} from '../src/utils/collectionAddressUtils.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const LEGACY_DB_FILE = path.join(DATA_DIR, 'stoqwise_db.json');
const LEGACY_DB_BACKUP_FILE = path.join(DATA_DIR, 'stoqwise_db.backup.json');

export function hashPassword(password: string, salt?: string): { hash: string; salt: string } {
  const generatedSalt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, generatedSalt, 1000, 64, 'sha512').toString('hex');
  return { hash, salt: generatedSalt };
}

export function verifyPassword(password: string, hash: string, salt: string): boolean {
  const result = hashPassword(password, salt);
  return result.hash === hash;
}

export function hashAdminPassword(password: string, salt?: string): { hash: string; salt: string } {
  const generatedSalt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, generatedSalt, 64).toString('hex');
  return { hash, salt: generatedSalt };
}

export function verifyAdminPassword(password: string, hash: string, salt: string): boolean {
  if (!password || !hash || !salt) return false;
  const candidateBuf = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(hash, 'hex');
  if (candidateBuf.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(candidateBuf, storedBuf);
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function normalizeUsername(username: string): string {
  return username.trim();
}

export function isValidUsername(username: string): boolean {
  return /^[a-zA-Z0-9_.]{3,30}$/.test(username.trim());
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function addDaysIso(baseIso: string, days: number): string {
  return new Date(new Date(baseIso).getTime() + days * DAY_MS).toISOString();
}

export class DatabaseQueryError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, { cause });
    this.name = 'DatabaseQueryError';
  }
}

export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

export class ValidationError extends Error {
  statusCode: number;
  constructor(message: string, statusCode: number = 400) {
    super(message);
    this.name = 'ValidationError';
    this.statusCode = statusCode;
  }
}

function wrapDbError(context: string, err: unknown): never {
  if (err instanceof DatabaseQueryError || err instanceof ConflictError || err instanceof ValidationError) {
    throw err;
  }
  console.error(`Database query failed (${context}):`, err);
  throw new DatabaseQueryError('Database query failed. Please try again later.', err);
}

// ==========================================
// LEGACY JSON TO CLOUD SQL IDEMPOTENT MIGRATION
// ==========================================

let migrationPromise: Promise<void> | null = null;
let migrationCompleted = false;

function readLegacyJsonSnapshot(): any | null {
  for (const filePath of [LEGACY_DB_FILE, LEGACY_DB_BACKUP_FILE]) {
    try {
      if (fs.existsSync(filePath)) {
        const raw = fs.readFileSync(filePath, 'utf-8');
        if (raw && raw.trim()) {
          return JSON.parse(raw);
        }
      }
    } catch (err) {
      console.warn(`Could not parse legacy DB file ${filePath}:`, err);
    }
  }
  return null;
}

async function ensurePlatformInitialized(): Promise<void> {
  const now = new Date().toISOString();
  await db
    .insert(platformSettings)
    .values({
      id: 'default',
      ownerSetupCompleted: false,
      proPriceNgn: 10000,
      annualPriceNgn: 100000,
      businessPriceNgn: 15000,
      businessAnnualPriceNgn: 150000,
      trialDays: 14,
      commissionPercentage: 30,
      paymentBankName: 'PalmPay',
      paymentAccountName: 'OGADINMA PRINCE UCHENDU',
      paymentAccountNumber: '09126254032',
      updatedAt: now,
    })
    .onConflictDoNothing();

  const settingsRows = await db.select().from(platformSettings).where(eq(platformSettings.id, 'default')).limit(1);
  const configuredTrialDays = settingsRows[0]?.trialDays ?? 14;

  // Backfill any pre-existing companies missing trial start/end dates
  const missingTrial = await db
    .select({ id: companies.id })
    .from(companies)
    .where(sql`${companies.trialStartsAt} IS NULL OR ${companies.trialEndsAt} IS NULL`);

  if (missingTrial.length > 0) {
    const trialEnds = addDaysIso(now, configuredTrialDays);
    for (const row of missingTrial) {
      await db
        .update(companies)
        .set({
          subscriptionStatus: 'trial',
          subscriptionPlanType: 'trial',
          trialStartsAt: now,
          trialEndsAt: trialEnds,
        })
        .where(eq(companies.id, row.id));
    }
  }
}

async function ensureSchemaColumns(): Promise<void> {
  // Schema DDL is managed via drizzle-kit push (SQL_ADMIN_USER), never executed by runtime SQL_USER.
}

async function repairTemporaryWaybillCodes(): Promise<void> {
  try {
    const tempRows = await db
      .select({
        id: consignments.id,
        companyId: consignments.companyId,
        code: consignments.code,
        parcelCount: consignments.parcelCount,
      })
      .from(consignments)
      .where(ilike(consignments.code, 'TEMP-%'));

    if (tempRows.length === 0) return;

    const [activeCodes, deletedCodes] = await Promise.all([
      db.select({ code: consignments.code }).from(consignments),
      db.select({ code: deletedWaybillCodes.code }).from(deletedWaybillCodes),
    ]);
    const usedCodes = new Set<string>([
      ...activeCodes.map((r) => r.code.toUpperCase()),
      ...deletedCodes.map((r) => r.code.toUpperCase()),
    ]);

    const now = new Date().toISOString();
    for (const row of tempRows) {
      const nextCode = generateConsignmentCode(usedCodes, Math.max(1, Number(row.parcelCount) || 1));
      usedCodes.add(nextCode.toUpperCase());
      await db
        .update(consignments)
        .set({ code: nextCode, updatedAt: now })
        .where(eq(consignments.id, row.id));
      await Promise.all([
        db
          .update(collections)
          .set({ consignmentCode: nextCode })
          .where(and(eq(collections.companyId, row.companyId), eq(collections.consignmentId, row.id))),
        db
          .update(damageReports)
          .set({ consignmentCode: nextCode })
          .where(and(eq(damageReports.companyId, row.companyId), eq(damageReports.consignmentId, row.id))),
        db
          .update(missingReports)
          .set({ consignmentCode: nextCode })
          .where(and(eq(missingReports.companyId, row.companyId), eq(missingReports.consignmentCode, row.code))),
      ]);
    }
  } catch (err) {
    console.warn('[STOQWISE] Could not repair temporary waybill codes on startup:', err);
  }
}

export async function ensureLegacyDataMigrated(): Promise<void> {
  if (migrationCompleted) return;
  if (migrationPromise) return migrationPromise;

  migrationPromise = (async () => {
    try {
      await ensureSchemaColumns();
      const existingRows = await db.select({ id: companies.id }).from(companies).limit(1);
      if (existingRows.length > 0) {
        await ensurePlatformInitialized();
        await repairTemporaryWaybillCodes();
        migrationCompleted = true;
        return;
      }

      const legacy = readLegacyJsonSnapshot();
      if (!legacy) {
        await ensurePlatformInitialized();
        migrationCompleted = true;
        return;
      }

      const now = new Date().toISOString();

      await db.transaction(async (tx) => {
        // 1. Companies
        const legacyCompanies = Array.isArray(legacy.companies) ? legacy.companies : [];
        const existingCompRows = await tx.select({ id: companies.id, code: companies.code }).from(companies);
        const existingCompanyIds = new Set(existingCompRows.map((c) => c.id));
        const usedCodes = new Set(existingCompRows.map((c) => c.code.toUpperCase()));

        for (const c of legacyCompanies) {
          if (!c?.id || existingCompanyIds.has(c.id)) continue;
          let code = (c.code || '').trim().toUpperCase();
          if (!code || usedCodes.has(code)) {
            code = generateCompanyCode(c.name || 'Transport', usedCodes);
            let counter = 2;
            while (usedCodes.has(code)) {
              code = `${code}-${counter++}`;
            }
          }
          usedCodes.add(code);
          await tx
            .insert(companies)
            .values({
              id: c.id,
              name: c.name || 'Transport Company',
              code,
              profile: c.profile ?? null,
              contactEmail: (c.contactEmail || '').trim().toLowerCase(),
              contactPhone: c.contactPhone || '',
              address: c.address || '',
              state: c.state || 'Lagos',
              cacNumber: c.cacNumber ?? null,
              createdAt: c.createdAt || now,
            })
            .onConflictDoNothing();
        }

        // Refresh valid company IDs for foreign key safety
        const allCompRows = await tx.select({ id: companies.id }).from(companies);
        const validCompanyIds = new Set(allCompRows.map((c) => c.id));

        // 2. Users
        for (const u of Array.isArray(legacy.users) ? legacy.users : []) {
          if (!u?.id || !u?.companyId || !validCompanyIds.has(u.companyId)) continue;
          await tx
            .insert(users)
            .values({
              id: u.id,
              companyId: u.companyId,
              fullName: u.fullName || 'User',
              email: (u.email || '').trim().toLowerCase(),
              passwordHash: u.passwordHash || '',
              salt: u.salt || '',
              role: u.role || 'storekeeper',
              departmentId: u.departmentId ?? null,
              branchId: u.branchId ?? null,
              permissions: u.permissions || {
                canRegister: true,
                canEdit: false,
                canCollect: true,
                canViewReports: false,
                canAccessAllBranches: false,
                canManageEmployees: false,
                canManageSettings: false,
              },
              status: u.status || 'active',
              createdAt: u.createdAt || now,
              lastLoginAt: u.lastLoginAt ?? null,
            })
            .onConflictDoNothing();
        }

        // 3. Departments
        for (const d of Array.isArray(legacy.departments) ? legacy.departments : []) {
          if (!d?.id || !validCompanyIds.has(d.companyId)) continue;
          await tx
            .insert(departments)
            .values({
              id: d.id,
              companyId: d.companyId,
              name: d.name || 'Operations',
              description: d.description || '',
              status: d.status || 'active',
              createdAt: d.createdAt || now,
            })
            .onConflictDoNothing();
        }

        // 4. Branches
        for (const b of Array.isArray(legacy.branches) ? legacy.branches : []) {
          if (!b?.id || !validCompanyIds.has(b.companyId)) continue;
          await tx
            .insert(branches)
            .values({
              id: b.id,
              companyId: b.companyId,
              name: b.name || 'Main Hub',
              code: (b.code || 'MAIN-01').toUpperCase(),
              address: b.address || '',
              state: b.state || 'Lagos',
              phone: b.phone || '',
              status: b.status || 'active',
              createdAt: b.createdAt || now,
            })
            .onConflictDoNothing();
        }

        // 5. Drivers
        for (const drv of Array.isArray(legacy.drivers) ? legacy.drivers : []) {
          if (!drv?.id || !validCompanyIds.has(drv.companyId)) continue;
          await tx
            .insert(drivers)
            .values({
              id: drv.id,
              companyId: drv.companyId,
              fullName: drv.fullName || 'Driver',
              phoneNumber: drv.phoneNumber || '',
              motorNumber: drv.motorNumber ? String(drv.motorNumber).trim().toUpperCase() : null,
              licenseNumber: drv.licenseNumber ?? null,
              notes: drv.notes ?? null,
              createdAt: drv.createdAt || now,
            })
            .onConflictDoNothing();
        }

        // 6. Vehicles
        for (const veh of Array.isArray(legacy.vehicles) ? legacy.vehicles : []) {
          if (!veh?.id || !validCompanyIds.has(veh.companyId)) continue;
          await tx
            .insert(vehicles)
            .values({
              id: veh.id,
              companyId: veh.companyId,
              vehicleNumber: (veh.vehicleNumber || '').toUpperCase(),
              vehicleType: veh.vehicleType || 'Commercial Bus / Van',
              driverId: veh.driverId ?? null,
              notes: veh.notes ?? null,
              createdAt: veh.createdAt || now,
            })
            .onConflictDoNothing();
        }

        // 7. Consignments
        for (const c of Array.isArray(legacy.consignments) ? legacy.consignments : []) {
          if (!c?.id || !validCompanyIds.has(c.companyId) || !c.code) continue;
          await tx
            .insert(consignments)
            .values({
              id: c.id,
              companyId: c.companyId,
              companyCode: c.companyCode ?? null,
              code: c.code.trim().toUpperCase(),
              fromCity: c.fromCity ?? null,
              toCity: c.toCity ?? null,
              senderName: c.senderName ?? null,
              senderPhone: c.senderPhone ?? null,
              receiverName: c.receiverName ?? null,
              receiverPhone: c.receiverPhone ?? null,
              driverId: c.driverId ?? null,
              driverName: c.driverName ?? null,
              driverPhone: c.driverPhone ?? null,
              vehicleId: c.vehicleId ?? null,
              vehicleNumber: c.vehicleNumber ?? null,
              branchId: c.branchId || '',
              originBranchId: c.originBranchId ?? (c.branchId || null),
              destinationBranchId: c.destinationBranchId ?? null,
              departmentId: c.departmentId ?? null,
              registeredByUserId: c.registeredByUserId || 'system',
              registeredByName: c.registeredByName || 'Staff',
              isCustomerInitiated: !!c.isCustomerInitiated,
              parcelCount: Number(c.parcelCount) || 1,
              collectedCount: Number(c.collectedCount) || 0,
              remainingCount: Number(c.remainingCount) ?? Number(c.parcelCount) ?? 1,
              status: c.status || 'in_storage',
              storageLocation: c.storageLocation || 'Storehouse Floor',
              description: c.description || '',
              photos: Array.isArray(c.photos) ? c.photos : [],
              isDamaged: !!c.isDamaged,
              damageNotes: c.damageNotes ?? null,
              damagePhotos: Array.isArray(c.damagePhotos) ? c.damagePhotos : [],
              dispatchedAt: c.dispatchedAt ?? null,
              arrivalConfirmedAt: c.arrivalConfirmedAt ?? null,
              verifiedByUserId: c.verifiedByUserId ?? null,
              verifiedByName: c.verifiedByName ?? null,
              receivedByUserId: c.receivedByUserId ?? null,
              receivedByName: c.receivedByName ?? null,
              receivedAt: c.receivedAt || c.createdAt || now,
              waybillPaymentStatus: c.waybillPaymentStatus ?? null,
              waybillPrice: c.waybillPrice ?? null,
              storekeepingPaymentStatus: c.storekeepingPaymentStatus ?? null,
              storekeepingPrice: c.storekeepingPrice ?? null,
              createdAt: c.createdAt || now,
              updatedAt: c.updatedAt || now,
            })
            .onConflictDoNothing();
        }

        // 8. Collections
        for (const col of Array.isArray(legacy.collections) ? legacy.collections : []) {
          if (!col?.id || !validCompanyIds.has(col.companyId)) continue;
          await tx
            .insert(collections)
            .values({
              id: col.id,
              companyId: col.companyId,
              consignmentId: col.consignmentId,
              consignmentCode: col.consignmentCode || '',
              quantityCollected: Number(col.quantityCollected) || 1,
              remainingAfter: Number(col.remainingAfter) || 0,
              collectorName: col.collectorName ?? null,
              collectorPhone: col.collectorPhone ?? null,
              collectorIdType: col.collectorIdType ?? null,
              notes: col.notes ?? null,
              collectedByUserId: col.collectedByUserId || 'system',
              collectedByName: col.collectedByName || 'Staff',
              branchId: col.branchId || '',
              timestamp: col.timestamp || now,
            })
            .onConflictDoNothing();
        }

        // 9. Damage Reports
        for (const dmg of Array.isArray(legacy.damageReports) ? legacy.damageReports : []) {
          if (!dmg?.id || !validCompanyIds.has(dmg.companyId)) continue;
          await tx
            .insert(damageReports)
            .values({
              id: dmg.id,
              companyId: dmg.companyId,
              consignmentId: dmg.consignmentId,
              consignmentCode: dmg.consignmentCode || '',
              description: dmg.description || '',
              severity: dmg.severity || 'moderate',
              photos: Array.isArray(dmg.photos) ? dmg.photos : [],
              reportedByUserId: dmg.reportedByUserId || 'system',
              reportedByName: dmg.reportedByName || 'Staff',
              branchId: dmg.branchId || '',
              timestamp: dmg.timestamp || now,
            })
            .onConflictDoNothing();
        }

        // 10. Missing Reports
        for (const mr of Array.isArray(legacy.missingReports) ? legacy.missingReports : []) {
          if (!mr?.id || !validCompanyIds.has(mr.companyId)) continue;
          await tx
            .insert(missingReports)
            .values({
              id: mr.id,
              companyId: mr.companyId,
              branchId: mr.branchId || '',
              consignmentCode: mr.consignmentCode || '',
              reportedByUserId: mr.reportedByUserId || 'system',
              reportedByName: mr.reportedByName || 'Staff',
              reportedAt: mr.reportedAt || now,
              missingCount: Number(mr.missingCount) || 1,
              lastKnownLocation: mr.lastKnownLocation || 'Unknown Shelf',
              investigationStatus: mr.investigationStatus || 'investigating',
              notes: mr.notes || '',
            })
            .onConflictDoNothing();
        }

        // 11. Deleted Waybill Codes
        for (const code of Array.isArray(legacy.deletedWaybillCodes) ? legacy.deletedWaybillCodes : []) {
          if (!code) continue;
          await tx
            .insert(deletedWaybillCodes)
            .values({ code: String(code).trim().toUpperCase(), deletedAt: now })
            .onConflictDoNothing();
        }

        // 12. Policy Acceptances
        for (const pa of Array.isArray(legacy.policyAcceptances) ? legacy.policyAcceptances : []) {
          if (!pa?.id || !validCompanyIds.has(pa.companyId)) continue;
          await tx
            .insert(policyAcceptances)
            .values({
              id: pa.id,
              userId: pa.userId,
              companyId: pa.companyId,
              documentType: pa.documentType,
              documentName: pa.documentName,
              version: pa.version || '1.0',
              acceptedAt: pa.acceptedAt || now,
              ipAddress: pa.ipAddress ?? '',
              userAgent: pa.userAgent ?? '',
            })
            .onConflictDoNothing();
        }

        // 13. Audit Logs
        for (const log of Array.isArray(legacy.auditLogs) ? legacy.auditLogs : []) {
          if (!log?.id || !validCompanyIds.has(log.companyId)) continue;
          await tx
            .insert(auditLogs)
            .values({
              id: log.id,
              companyId: log.companyId,
              userId: log.userId || 'system',
              userName: log.userName || 'System',
              action: log.action || 'EVENT',
              entityType: log.entityType || 'SYSTEM',
              entityId: log.entityId || '',
              previousValue: log.previousValue ?? null,
              newValue: log.newValue ?? null,
              details: log.details ?? null,
              timestamp: log.timestamp || now,
            })
            .onConflictDoNothing();
        }
      });

      await ensurePlatformInitialized();
      await repairTemporaryWaybillCodes();
      migrationCompleted = true;
    } catch (err) {
      migrationPromise = null;
      throw wrapDbError('ensureLegacyDataMigrated', err);
    }
  })();

  return migrationPromise;
}

// Row-to-Domain Mappers
function mapCompany(r: typeof companies.$inferSelect): Company {
  return {
    id: r.id,
    name: r.name,
    code: r.code,
    profile: r.profile ?? undefined,
    contactEmail: r.contactEmail,
    contactPhone: r.contactPhone,
    address: r.address,
    state: r.state,
    cacNumber: r.cacNumber ?? undefined,
    subscriptionStatus: (r.subscriptionStatus as SubscriptionStatus) || 'trial',
    trialStartsAt: r.trialStartsAt ?? undefined,
    trialEndsAt: r.trialEndsAt ?? undefined,
    subscriptionStartsAt: r.subscriptionStartsAt ?? undefined,
    subscriptionEndsAt: r.subscriptionEndsAt ?? undefined,
    subscriptionPlanType: (r.subscriptionPlanType as 'trial' | BillingCycle | undefined) ?? undefined,
    subscriptionTier: normalizeSubscriptionTier(r.subscriptionTier),
    lockedMonthlyPriceNgn: r.lockedMonthlyPriceNgn ?? null,
    lockedAnnualPriceNgn: r.lockedAnnualPriceNgn ?? null,
    isSuspended: !!r.isSuspended,
    suspendedAt: r.suspendedAt ?? undefined,
    suspendedReason: r.suspendedReason ?? undefined,
    referredByUserId: r.referredByUserId ?? undefined,
    referredByReferrerId: r.referredByReferrerId ?? undefined,
    referredByCode: r.referredByCode ?? undefined,
    referredByUsername: r.referredByUsername ?? undefined,
    aiScannerEnabled: r.aiScannerEnabled ?? true,
    customerTrackingEnabled: r.customerTrackingEnabled ?? true,
    createdAt: r.createdAt,
  };
}

function mapUserWithAuth(r: typeof users.$inferSelect): User & { passwordHash: string; salt: string } {
  return {
    id: r.id,
    companyId: r.companyId,
    fullName: r.fullName,
    username: r.username ?? undefined,
    email: r.email,
    emailVerified: r.emailVerified ?? true,
    passwordHash: r.passwordHash,
    salt: r.salt,
    role: r.role as UserRole,
    departmentId: r.departmentId ?? undefined,
    branchId: r.branchId ?? undefined,
    preferredBranchId: r.preferredBranchId ?? null,
    permissions: r.permissions,
    status: (r.status as 'active' | 'inactive') || 'active',
    createdAt: r.createdAt,
    lastLoginAt: r.lastLoginAt ?? undefined,
  };
}

function stripPassword(u: User & { passwordHash: string; salt: string }): User {
  const { passwordHash, salt, ...safe } = u;
  return safe;
}

function mapSubscriptionPayment(r: typeof subscriptionPayments.$inferSelect): SubscriptionPayment {
  return {
    id: r.id,
    companyId: r.companyId,
    companyName: r.companyName,
    companyCode: r.companyCode,
    planName: r.planName,
    planTier: normalizeSubscriptionTier(r.planTier),
    billingCycle: (r.billingCycle as BillingCycle) || 'monthly',
    durationDays: r.durationDays ?? ((r.billingCycle === 'annual') ? 365 : 30),
    recordedManually: !!r.recordedManually,
    amountNgn: r.amountNgn,
    submittedByUserId: r.submittedByUserId,
    submittedByName: r.submittedByName,
    bankNameUsed: r.bankNameUsed,
    accountNameUsed: r.accountNameUsed,
    accountNumberUsed: r.accountNumberUsed,
    transferReference: r.transferReference ?? undefined,
    evidenceImage: r.evidenceImage,
    notes: r.notes ?? undefined,
    status: (r.status as 'pending' | 'approved' | 'rejected') || 'pending',
    rejectionReason: r.rejectionReason ?? undefined,
    subscriptionStartAt: r.subscriptionStartAt ?? undefined,
    subscriptionEndAt: r.subscriptionEndAt ?? undefined,
    referredByReferrerId: r.referredByReferrerId ?? undefined,
    referredByUsername: r.referredByUsername ?? undefined,
    referredByCode: r.referredByCode ?? undefined,
    reviewedAt: r.reviewedAt ?? undefined,
    createdAt: r.createdAt,
  };
}

function mapReferrer(r: typeof referrers.$inferSelect): Referrer {
  return {
    id: r.id,
    userId: r.userId,
    companyId: r.companyId,
    stoqwiseUsername: r.stoqwiseUsername,
    fullLegalName: r.fullLegalName,
    phoneNumber: r.phoneNumber,
    bankName: r.bankName,
    bankAccountName: r.bankAccountName,
    bankAccountNumber: r.bankAccountNumber,
    acceptedTerms: !!r.acceptedTerms,
    acceptedTermsAt: r.acceptedTermsAt,
    status: (r.status as 'pending' | 'approved' | 'rejected') || 'pending',
    referralCode: r.referralCode ?? undefined,
    rejectionReason: r.rejectionReason ?? undefined,
    reviewedAt: r.reviewedAt ?? undefined,
    createdAt: r.createdAt,
  };
}

function mapReferralCommission(r: typeof referralCommissions.$inferSelect): ReferralCommission {
  return {
    id: r.id,
    referrerId: r.referrerId,
    referrerLegalName: r.referrerLegalName,
    referrerUsername: r.referrerUsername,
    referrerPhone: r.referrerPhone,
    referrerBankName: r.referrerBankName,
    referrerBankAccountName: r.referrerBankAccountName,
    referrerBankAccountNumber: r.referrerBankAccountNumber,
    referredCompanyId: r.referredCompanyId,
    referredCompanyName: r.referredCompanyName,
    referredCompanyCode: r.referredCompanyCode,
    paymentTransactionId: r.paymentTransactionId,
    paymentAmountNgn: r.paymentAmountNgn,
    paymentDate: r.paymentDate,
    commissionPercentage: Number(r.commissionPercentage),
    commissionAmountNgn: r.commissionAmountNgn,
    status: (r.status as 'not_paid' | 'paid') || 'not_paid',
    payoutDate: r.payoutDate ?? undefined,
    amountPaidNgn: r.amountPaidNgn ?? undefined,
    paymentReference: r.paymentReference ?? undefined,
    earnedAt: r.earnedAt,
    updatedAt: r.updatedAt,
  };
}

function mapAdminActivityLog(r: typeof adminActivityLogs.$inferSelect): AdminActivityLog {
  return {
    id: r.id,
    action: r.action,
    entityType: r.entityType,
    entityId: r.entityId,
    details: r.details,
    previousValue: r.previousValue ?? null,
    newValue: r.newValue ?? null,
    performedBy: r.performedBy ?? null,
    metadata: r.metadata ?? undefined,
    timestamp: r.timestamp,
  };
}

function mapPricingHistory(r: typeof pricingHistory.$inferSelect): PricingHistoryRecord {
  return {
    id: r.id,
    previousMonthlyPriceNgn: r.previousMonthlyPriceNgn,
    newMonthlyPriceNgn: r.newMonthlyPriceNgn,
    previousAnnualPriceNgn: r.previousAnnualPriceNgn,
    newAnnualPriceNgn: r.newAnnualPriceNgn,
    applyMode: (r.applyMode as PricingApplyMode) || 'new_only',
    changedBy: r.changedBy,
    notes: r.notes ?? null,
    createdAt: r.createdAt,
  };
}

function mapInAppNotification(r: typeof inAppNotifications.$inferSelect): InAppNotification {
  return {
    id: r.id,
    title: r.title,
    message: r.message,
    targetType: (r.targetType as 'all' | 'company') || 'all',
    targetCompanyId: r.targetCompanyId ?? null,
    targetCompanyName: r.targetCompanyName ?? null,
    createdBy: r.createdBy,
    createdAt: r.createdAt,
  };
}

export function computeSubscriptionInfo(
  company: Company,
  settings?: {
    proPriceNgn?: number;
    annualPriceNgn?: number;
    businessPriceNgn?: number;
    businessAnnualPriceNgn?: number;
    trialDays?: number;
  }
): CompanySubscriptionInfo {
  const nowMs = Date.now();
  const subscriptionTier: SubscriptionTier = normalizeSubscriptionTier(company.subscriptionTier);
  const planDef = STOQWISE_PLAN_CONFIG[subscriptionTier];
  const proPriceNgn = settings?.proPriceNgn ?? 10000;
  const annualPriceNgn = settings?.annualPriceNgn ?? 100000;
  const businessPriceNgn = settings?.businessPriceNgn ?? 15000;
  const businessAnnualPriceNgn = settings?.businessAnnualPriceNgn ?? 150000;
  const renewalMonthlyPriceNgn =
    subscriptionTier === 'business'
      ? businessPriceNgn
      : (company.lockedMonthlyPriceNgn ?? proPriceNgn);
  const renewalAnnualPriceNgn =
    subscriptionTier === 'business'
      ? businessAnnualPriceNgn
      : (company.lockedAnnualPriceNgn ?? annualPriceNgn);
  const trialDays = settings?.trialDays ?? 14;
  const maxBranches = planDef.maxBranches;
  const maxWorkers = planDef.maxWorkers;

  const baseFields = {
    subscriptionTier,
    maxBranches,
    maxWorkers,
    proPriceNgn,
    annualPriceNgn,
    businessPriceNgn,
    businessAnnualPriceNgn,
    renewalMonthlyPriceNgn,
    renewalAnnualPriceNgn,
    lockedMonthlyPriceNgn: company.lockedMonthlyPriceNgn ?? null,
    lockedAnnualPriceNgn: company.lockedAnnualPriceNgn ?? null,
    trialDays,
    trialStartsAt: company.trialStartsAt,
    trialEndsAt: company.trialEndsAt,
    subscriptionStartsAt: company.subscriptionStartsAt,
    subscriptionEndsAt: company.subscriptionEndsAt,
  };

  if (company.isSuspended) {
    return {
      ...baseFields,
      effectiveStatus: 'suspended',
      planName: planDef.label,
      subscriptionPlanType: company.subscriptionPlanType ?? null,
      daysRemaining: 0,
      hasFullAccess: false,
      isReadOnlyExpired: false,
      isSuspended: true,
      suspendedReason: company.suspendedReason,
    };
  }

  const subEndMs = company.subscriptionEndsAt ? new Date(company.subscriptionEndsAt).getTime() : 0;
  if (subEndMs > nowMs) {
    const activeCycle = company.subscriptionPlanType === 'annual' ? 'annual' : 'monthly';
    return {
      ...baseFields,
      effectiveStatus: 'active',
      planName: `${planDef.label} (${activeCycle === 'annual' ? 'Annual' : 'Monthly'})`,
      subscriptionPlanType: activeCycle,
      daysRemaining: Math.max(1, Math.ceil((subEndMs - nowMs) / DAY_MS)),
      hasFullAccess: true,
      isReadOnlyExpired: false,
      isSuspended: false,
    };
  }

  const trialEndMs = company.trialEndsAt ? new Date(company.trialEndsAt).getTime() : 0;
  if (trialEndMs > nowMs) {
    const startMs = company.trialStartsAt ? new Date(company.trialStartsAt).getTime() : new Date(company.createdAt).getTime();
    const companyTrialWindowDays =
      startMs && trialEndMs > startMs ? Math.max(1, Math.round((trialEndMs - startMs) / DAY_MS)) : trialDays;
    return {
      ...baseFields,
      effectiveStatus: 'trial',
      planName: `${companyTrialWindowDays}-Day Free Trial`,
      subscriptionPlanType: 'trial',
      daysRemaining: Math.max(1, Math.ceil((trialEndMs - nowMs) / DAY_MS)),
      hasFullAccess: true,
      isReadOnlyExpired: false,
      isSuspended: false,
    };
  }

  return {
    ...baseFields,
    effectiveStatus: 'expired',
    planName: `${planDef.label} (Subscription Required)`,
    subscriptionPlanType: company.subscriptionPlanType ?? null,
    daysRemaining: 0,
    hasFullAccess: false,
    isReadOnlyExpired: true,
    isSuspended: false,
  };
}

function mapBranch(r: typeof branches.$inferSelect): Branch {
  return {
    id: r.id,
    companyId: r.companyId,
    name: r.name,
    code: r.code,
    address: r.address,
    state: r.state,
    phone: r.phone,
    isHeadquarters: !!r.isHeadquarters,
    status: (r.status as 'active' | 'inactive') || 'active',
    createdAt: r.createdAt,
  };
}

function mapDepartment(r: typeof departments.$inferSelect): Department {
  return {
    id: r.id,
    companyId: r.companyId,
    name: r.name,
    description: r.description,
    status: (r.status as 'active' | 'inactive') || 'active',
    createdAt: r.createdAt,
  };
}

function mapDriver(r: typeof drivers.$inferSelect): Driver {
  return {
    id: r.id,
    companyId: r.companyId,
    fullName: r.fullName,
    phoneNumber: r.phoneNumber,
    motorNumber: r.motorNumber ?? undefined,
    licenseNumber: r.licenseNumber ?? undefined,
    notes: r.notes ?? undefined,
    createdAt: r.createdAt,
  };
}

function mapVehicle(r: typeof vehicles.$inferSelect): Vehicle {
  return {
    id: r.id,
    companyId: r.companyId,
    vehicleNumber: r.vehicleNumber,
    vehicleType: r.vehicleType,
    driverId: r.driverId ?? undefined,
    notes: r.notes ?? undefined,
    createdAt: r.createdAt,
  };
}

function mapConsignment(
  r: Omit<typeof consignments.$inferSelect, 'photos' | 'damagePhotos'> & {
    photos?: unknown;
    damagePhotos?: unknown;
  }
): Consignment {
  return {
    id: r.id,
    companyId: r.companyId,
    companyCode: r.companyCode ?? undefined,
    code: r.code,
    fromCity: r.fromCity ?? undefined,
    toCity: r.toCity ?? undefined,
    senderName: r.senderName ?? undefined,
    senderPhone: r.senderPhone ?? undefined,
    receiverName: r.receiverName ?? undefined,
    receiverPhone: r.receiverPhone ?? undefined,
    driverId: r.driverId ?? undefined,
    driverName: r.driverName ?? undefined,
    driverPhone: r.driverPhone ?? undefined,
    vehicleId: r.vehicleId ?? undefined,
    vehicleNumber: r.vehicleNumber ?? undefined,
    branchId: r.branchId,
    originBranchId: r.originBranchId ?? undefined,
    destinationBranchId: r.destinationBranchId ?? undefined,
    departmentId: r.departmentId ?? undefined,
    registeredByUserId: r.registeredByUserId,
    registeredByName: r.registeredByName,
    isCustomerInitiated: !!r.isCustomerInitiated,
    parcelCount: r.parcelCount,
    collectedCount: r.collectedCount,
    remainingCount: r.remainingCount,
    status: r.status as ParcelStatus,
    storageLocation: r.storageLocation,
    description: r.description,
    photos: Array.isArray(r.photos) ? r.photos : [],
    isDamaged: !!r.isDamaged,
    damageNotes: r.damageNotes ?? undefined,
    damagePhotos: Array.isArray(r.damagePhotos) ? r.damagePhotos : [],
    dispatchedAt: r.dispatchedAt ?? undefined,
    arrivalConfirmedAt: r.arrivalConfirmedAt ?? undefined,
    verifiedByUserId: r.verifiedByUserId ?? undefined,
    verifiedByName: r.verifiedByName ?? undefined,
    receivedByUserId: r.receivedByUserId ?? undefined,
    receivedByName: r.receivedByName ?? undefined,
    receivedAt: r.receivedAt,
    waybillPaymentStatus: (r.waybillPaymentStatus as 'paid' | 'not_paid' | undefined) ?? undefined,
    waybillPrice: r.waybillPrice ?? undefined,
    waybillPaidAt: r.waybillPaidAt ?? undefined,
    storekeepingPaymentStatus: (r.storekeepingPaymentStatus as 'paid' | 'not_paid' | undefined) ?? undefined,
    storekeepingPrice: r.storekeepingPrice ?? undefined,
    storekeepingPaidAt: r.storekeepingPaidAt ?? undefined,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

function mapCollection(r: typeof collections.$inferSelect): CollectionRecord {
  return {
    id: r.id,
    companyId: r.companyId,
    consignmentId: r.consignmentId,
    consignmentCode: r.consignmentCode,
    quantityCollected: r.quantityCollected,
    remainingAfter: r.remainingAfter,
    collectorName: r.collectorName ?? undefined,
    collectorPhone: r.collectorPhone ?? undefined,
    collectorIdType: r.collectorIdType ?? undefined,
    notes: r.notes ?? undefined,
    waybillAmountPaid: r.waybillAmountPaid ?? undefined,
    storekeepingAmountPaid: r.storekeepingAmountPaid ?? undefined,
    paymentRecordedAt: r.paymentRecordedAt ?? undefined,
    collectedByUserId: r.collectedByUserId,
    collectedByName: r.collectedByName,
    branchId: r.branchId,
    timestamp: r.timestamp,
  };
}

function mapDamageReport(r: typeof damageReports.$inferSelect): DamageReport {
  return {
    id: r.id,
    companyId: r.companyId,
    consignmentId: r.consignmentId,
    consignmentCode: r.consignmentCode,
    description: r.description,
    severity: (r.severity as 'minor' | 'moderate' | 'severe') || 'moderate',
    photos: Array.isArray(r.photos) ? r.photos : [],
    reportedByUserId: r.reportedByUserId,
    reportedByName: r.reportedByName,
    branchId: r.branchId,
    timestamp: r.timestamp,
  };
}

function mapMissingReport(r: typeof missingReports.$inferSelect): MissingParcelReport {
  return {
    id: r.id,
    companyId: r.companyId,
    branchId: r.branchId,
    consignmentCode: r.consignmentCode,
    reportedByUserId: r.reportedByUserId,
    reportedByName: r.reportedByName,
    reportedAt: r.reportedAt,
    missingCount: r.missingCount,
    lastKnownLocation: r.lastKnownLocation,
    investigationStatus: (r.investigationStatus as 'investigating' | 'found' | 'compensated' | 'closed') || 'investigating',
    notes: r.notes,
  };
}

function mapAuditLog(r: typeof auditLogs.$inferSelect): AuditLog {
  return {
    id: r.id,
    companyId: r.companyId,
    userId: r.userId,
    userName: r.userName,
    action: r.action,
    entityType: r.entityType,
    entityId: r.entityId,
    previousValue: r.previousValue ?? undefined,
    newValue: r.newValue ?? undefined,
    details: r.details ?? undefined,
    timestamp: r.timestamp,
  };
}

function mapPolicyAcceptance(r: typeof policyAcceptances.$inferSelect): PolicyAcceptanceRecord {
  return {
    id: r.id,
    userId: r.userId,
    companyId: r.companyId,
    documentType: r.documentType as 'terms_of_service' | 'privacy_policy',
    documentName: r.documentName,
    version: r.version,
    acceptedAt: r.acceptedAt,
    ipAddress: r.ipAddress ?? undefined,
    userAgent: r.userAgent ?? undefined,
  };
}

// ==========================================
// POSTGRESQL STOQWISE DATABASE ACCESS LAYER
// ==========================================

export const stoqwiseDb = {
  // Company
  async getCompany(companyId: string): Promise<Company | undefined> {
    try {
      await ensureLegacyDataMigrated();
      const rows = await db.select().from(companies).where(eq(companies.id, companyId)).limit(1);
      return rows[0] ? mapCompany(rows[0]) : undefined;
    } catch (err) {
      wrapDbError('getCompany', err);
    }
  },

  async getCompanyByCode(code: string): Promise<Company | undefined> {
    if (!code || !code.trim()) return undefined;
    try {
      await ensureLegacyDataMigrated();
      const trimmed = code.trim();
      const clean = trimmed.toUpperCase();
      const rows = await db
        .select()
        .from(companies)
        .where(or(eq(sql`UPPER(${companies.code})`, clean), eq(companies.id, trimmed)))
        .limit(1);
      return rows[0] ? mapCompany(rows[0]) : undefined;
    } catch (err) {
      wrapDbError('getCompanyByCode', err);
    }
  },

  async getCompanies(): Promise<Company[]> {
    try {
      await ensureLegacyDataMigrated();
      const rows = await db.select().from(companies).orderBy(asc(companies.createdAt));
      return rows.map(mapCompany);
    } catch (err) {
      wrapDbError('getCompanies', err);
    }
  },

  async registerCompanyWithSetup(params: {
    companyName: string;
    customCompanyCode?: string;
    suggestedCode?: string;
    companyProfile?: string;
    companyAddress?: string;
    companyState?: string;
    contactPhone?: string;
    adminFullName: string;
    adminUsername?: string;
    adminEmail: string;
    firebaseEmailVerified?: boolean;
    passwordHash: string;
    salt: string;
    referralCode?: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<{ company: Company; branch: Branch; department: Department; user: User; subscription: CompanySubscriptionInfo }> {
    try {
      await ensureLegacyDataMigrated();

      const cleanEmail = params.adminEmail.trim().toLowerCase();
      const rawUsername = (params.adminUsername || '').trim();
      const cleanUsername = rawUsername ? normalizeUsername(rawUsername).toLowerCase() : null;
      if (cleanUsername && !isValidUsername(cleanUsername)) {
        throw new ValidationError('Username must be 3-30 characters and contain only letters, numbers, dots, or underscores.');
      }
      const cleanName = params.companyName.trim();
      const cleanAddress = (params.companyAddress || '').trim();
      if (isPlaceholderAddress(cleanAddress)) {
        throw new ValidationError(
          'A complete Headquarters Address is required (street, area, and city) and cannot be blank or a generic placeholder.'
        );
      }
      const requestedCustom = (params.customCompanyCode || '').trim().toUpperCase().replace(/\s+/g, '-');
      const requestedSuggested = (params.suggestedCode || '').trim().toUpperCase().replace(/\s+/g, '-');
      const cleanRefCode = (params.referralCode || '').trim().toUpperCase();

      if (params.firebaseEmailVerified !== true) {
        throw new ValidationError('Email verification via Firebase Authentication is required before registering.');
      }

      return await db.transaction(async (tx) => {
        const now = new Date().toISOString();

        // 2. Verify email uniqueness inside transaction
        const existingUserRows = await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(sql`LOWER(${users.email})`, cleanEmail))
          .limit(1);

        if (existingUserRows.length > 0) {
          throw new ConflictError('An account with this email address already exists.');
        }

        // 3. Validate optional referral code
        let matchedReferrer: typeof referrers.$inferSelect | undefined;
        if (cleanRefCode) {
          const refRows = await tx
            .select()
            .from(referrers)
            .where(and(eq(sql`UPPER(${referrers.referralCode})`, cleanRefCode), eq(referrers.status, 'approved')))
            .limit(1);
          if (!refRows[0]) {
            throw new ValidationError('The referral code entered is invalid or not yet approved. Leave it blank if you do not have one.');
          }
          matchedReferrer = refRows[0];
        }

        // 4. Verify/assign strictly unique permanent Company Code
        const existingCompRows = await tx.select({ code: companies.code, name: companies.name }).from(companies);
        const existingCodeMap = new Map<string, string>(
          existingCompRows.map((r) => [r.code.trim().toUpperCase(), r.name])
        );
        const existingCodesSet = new Set<string>(existingCodeMap.keys());

        if (requestedCustom) {
          if (!/^[A-Z0-9-]{2,24}$/.test(requestedCustom)) {
            throw new ConflictError(
              'Company code must be 2–24 characters using only letters, numbers, or hyphens (e.g. ABC-NG).'
            );
          }
          const ownerName = existingCodeMap.get(requestedCustom);
          if (ownerName) {
            throw new ConflictError(
              `Company code '${requestedCustom}' is already registered to ${ownerName}. Every transport company must have a strictly unique code to prevent delivery and waybill complications. Please choose a different code.`
            );
          }
        }

        let assignedCode = requestedCustom || requestedSuggested;
        if (!assignedCode || !/^[A-Z0-9-]{2,24}$/.test(assignedCode) || existingCodesSet.has(assignedCode)) {
          assignedCode = generateCompanyCode(cleanName, existingCodesSet);
          let counter = 2;
          while (existingCodesSet.has(assignedCode)) {
            assignedCode = `${assignedCode}-${counter++}`;
          }
        }

        // Read trialDays setting
        const settingsRows = await tx.select().from(platformSettings).where(eq(platformSettings.id, 'default')).limit(1);
        const settings = settingsRows[0];
        const trialDays = settings?.trialDays ?? 14;
        const trialEndsAt = addDaysIso(now, trialDays);

        const companyId = `comp_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
        const branchId = `br_${Date.now()}_1`;
        const deptId = `dept_${Date.now()}_1`;
        const userId = `user_admin_${Date.now()}_${Math.floor(Math.random() * 1000)}`;

        const [insertedCompany] = await tx
          .insert(companies)
          .values({
            id: companyId,
            name: cleanName,
            code: assignedCode,
            profile: params.companyProfile || 'Transport & Parcel Logistics Services',
            contactEmail: cleanEmail,
            contactPhone: params.contactPhone?.trim() || '',
            address: cleanAddress,
            state: params.companyState || 'Lagos',
            cacNumber: null,
            subscriptionStatus: 'trial',
            subscriptionPlanType: 'trial',
            trialStartsAt: now,
            trialEndsAt,
            isSuspended: false,
            referredByUserId: matchedReferrer?.userId ?? null,
            referredByReferrerId: matchedReferrer?.id ?? null,
            referredByCode: matchedReferrer?.referralCode ?? null,
            referredByUsername: matchedReferrer?.stoqwiseUsername ?? null,
            createdAt: now,
          })
          .returning();

        const [insertedBranch] = await tx
          .insert(branches)
          .values({
            id: branchId,
            companyId,
            name: `${cleanName} Main Hub`,
            code: 'MAIN-01',
            address: cleanAddress,
            state: params.companyState || 'Lagos',
            phone: params.contactPhone?.trim() || '',
            isHeadquarters: true,
            status: 'active',
            createdAt: now,
          })
          .returning();

        const [insertedDept] = await tx
          .insert(departments)
          .values({
            id: deptId,
            companyId,
            name: 'Parcel Intake & Operations',
            description: 'Primary parcel receiving and storehouse management.',
            status: 'active',
            createdAt: now,
          })
          .returning();

        const permissions: UserPermissions = {
          canRegister: true,
          canEdit: true,
          canCollect: true,
          canViewReports: true,
          canAccessAllBranches: true,
          canManageEmployees: true,
          canManageSettings: true,
        };

        const [insertedUser] = await tx
          .insert(users)
          .values({
            id: userId,
            companyId,
            fullName: params.adminFullName.trim(),
            username: cleanUsername,
            email: cleanEmail,
            emailVerified: true,
            passwordHash: params.passwordHash,
            salt: params.salt,
            role: 'admin',
            branchId: insertedBranch.id,
            departmentId: insertedDept.id,
            permissions,
            status: 'active',
            createdAt: now,
            lastLoginAt: now,
          })
          .returning();

        await tx.insert(auditLogs).values({
          id: `aud_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
          companyId,
          userId: insertedUser.id,
          userName: insertedUser.fullName,
          action: 'COMPANY_REGISTERED',
          entityType: 'COMPANY',
          entityId: companyId,
          newValue: `Code: ${assignedCode}, Trial Ends: ${trialEndsAt}`,
          details: `Company '${insertedCompany.name}' (${assignedCode}) registered with admin '${insertedUser.fullName}' and ${trialDays}-day free trial.${matchedReferrer ? ` Referred by @${matchedReferrer.stoqwiseUsername}.` : ''}`,
          timestamp: now,
        });

        await tx.insert(policyAcceptances).values([
          {
            id: `acc_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
            userId: insertedUser.id,
            companyId,
            documentType: 'terms_of_service',
            documentName: 'Terms of Service',
            version: CURRENT_POLICY_VERSIONS.terms_of_service,
            acceptedAt: now,
            ipAddress: params.ipAddress || '',
            userAgent: params.userAgent || '',
          },
          {
            id: `acc_${Date.now() + 1}_${Math.floor(Math.random() * 10000)}`,
            userId: insertedUser.id,
            companyId,
            documentType: 'privacy_policy',
            documentName: 'Privacy Policy',
            version: CURRENT_POLICY_VERSIONS.privacy_policy,
            acceptedAt: now,
            ipAddress: params.ipAddress || '',
            userAgent: params.userAgent || '',
          },
        ]);

        const mappedComp = mapCompany(insertedCompany);
        return {
          company: mappedComp,
          branch: mapBranch(insertedBranch),
          department: mapDepartment(insertedDept),
          user: stripPassword(mapUserWithAuth(insertedUser)),
          subscription: computeSubscriptionInfo(mappedComp, settings),
        };
      });
    } catch (err: any) {
      if (err instanceof ConflictError || err instanceof ValidationError) throw err;
      if (err?.code === '23505') {
        if (String(err.constraint || '').includes('email')) {
          throw new ConflictError('An account with this email address already exists.');
        }
        throw new ConflictError('That Company Code is already registered. Please choose a different unique code.');
      }
      wrapDbError('registerCompanyWithSetup', err);
    }
  },

  async createCompany(company: Company): Promise<Company> {
    try {
      await ensureLegacyDataMigrated();
      const existingRows = await db.select({ id: companies.id, code: companies.code }).from(companies);
      const existingCodes = new Set(
        existingRows.filter((c) => c.id !== company.id && c.code).map((c) => c.code.trim().toUpperCase())
      );

      let cleanCode = (company.code || '').trim().toUpperCase();
      if (!cleanCode || existingCodes.has(cleanCode)) {
        cleanCode = generateCompanyCode(company.name, existingCodes);
      }
      let finalCode = cleanCode;
      let counter = 2;
      while (existingCodes.has(finalCode)) {
        finalCode = `${cleanCode}-${counter++}`;
      }

      const now = new Date().toISOString();
      const [saved] = await db
        .insert(companies)
        .values({
          id: company.id,
          name: company.name,
          code: finalCode,
          profile: company.profile ?? null,
          contactEmail: company.contactEmail.trim().toLowerCase(),
          contactPhone: company.contactPhone || '',
          address: company.address || '',
          state: company.state || 'Lagos',
          cacNumber: company.cacNumber ?? null,
          subscriptionStatus: company.subscriptionStatus || 'trial',
          trialStartsAt: company.trialStartsAt || now,
          trialEndsAt: company.trialEndsAt || addDaysIso(now, 14),
          createdAt: company.createdAt || now,
        })
        .onConflictDoUpdate({
          target: companies.id,
          set: {
            name: company.name,
            code: finalCode,
            profile: company.profile ?? null,
            contactEmail: company.contactEmail.trim().toLowerCase(),
            contactPhone: company.contactPhone || '',
            address: company.address || '',
            state: company.state || 'Lagos',
            cacNumber: company.cacNumber ?? null,
          },
        })
        .returning();
      return mapCompany(saved);
    } catch (err) {
      wrapDbError('createCompany', err);
    }
  },

  async updateCompany(companyId: string, updates: Partial<Company>): Promise<Company | undefined> {
    try {
      await ensureLegacyDataMigrated();
      const setPayload: any = {};
      if (updates.name !== undefined) {
        const cleanName = String(updates.name).trim();
        if (!cleanName) {
          throw new ValidationError('Company name cannot be empty.');
        }
        setPayload.name = cleanName;
      }
      if (updates.profile !== undefined) setPayload.profile = updates.profile;
      if (updates.contactEmail !== undefined) setPayload.contactEmail = updates.contactEmail;
      if (updates.contactPhone !== undefined) setPayload.contactPhone = String(updates.contactPhone).trim();
      if (updates.address !== undefined) {
        const cleanAddress = String(updates.address).trim();
        if (isPlaceholderAddress(cleanAddress)) {
          throw new ValidationError(
            'A complete Headquarters Address is required and cannot be blank or a generic placeholder.'
          );
        }
        setPayload.address = cleanAddress;
      }
      if (updates.state !== undefined) setPayload.state = String(updates.state).trim() || 'Lagos';
      if (updates.cacNumber !== undefined) setPayload.cacNumber = updates.cacNumber;
      if (updates.customerTrackingEnabled !== undefined) {
        setPayload.customerTrackingEnabled = !!updates.customerTrackingEnabled;
      }

      if (Object.keys(setPayload).length === 0) {
        return this.getCompany(companyId);
      }

      const [updated] = await db
        .update(companies)
        .set(setPayload)
        .where(eq(companies.id, companyId))
        .returning();
      return updated ? mapCompany(updated) : undefined;
    } catch (err) {
      if (err instanceof ValidationError) throw err;
      wrapDbError('updateCompany', err);
    }
  },

  // Users / Employees
  async getUsers(companyId: string): Promise<User[]> {
    try {
      await ensureLegacyDataMigrated();
      const rows = await db
        .select()
        .from(users)
        .where(eq(users.companyId, companyId))
        .orderBy(asc(users.createdAt));
      return rows.map((r) => stripPassword(mapUserWithAuth(r)));
    } catch (err) {
      wrapDbError('getUsers', err);
    }
  },

  async getUserById(userId: string): Promise<(User & { passwordHash: string; salt: string }) | undefined> {
    try {
      await ensureLegacyDataMigrated();
      const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
      return rows[0] ? mapUserWithAuth(rows[0]) : undefined;
    } catch (err) {
      wrapDbError('getUserById', err);
    }
  },

  async getUserByEmail(email: string): Promise<(User & { passwordHash: string; salt: string }) | undefined> {
    if (!email || !email.trim()) return undefined;
    try {
      await ensureLegacyDataMigrated();
      const clean = email.trim().toLowerCase();
      const rows = await db
        .select()
        .from(users)
        .where(eq(sql`LOWER(${users.email})`, clean))
        .limit(1);
      return rows[0] ? mapUserWithAuth(rows[0]) : undefined;
    } catch (err) {
      wrapDbError('getUserByEmail', err);
    }
  },

  async getUserByUsername(username: string): Promise<(User & { passwordHash: string; salt: string }) | undefined> {
    if (!username || !username.trim()) return undefined;
    try {
      await ensureLegacyDataMigrated();
      const clean = username.trim().toLowerCase();
      const rows = await db
        .select()
        .from(users)
        .where(eq(sql`LOWER(${users.username})`, clean))
        .limit(1);
      return rows[0] ? mapUserWithAuth(rows[0]) : undefined;
    } catch (err) {
      wrapDbError('getUserByUsername', err);
    }
  },

  async createUser(userData: User & { passwordHash: string; salt: string }): Promise<User> {
    try {
      await ensureLegacyDataMigrated();
      const cleanEmail = userData.email.trim().toLowerCase();
      const cleanUsername = userData.username ? normalizeUsername(userData.username) : null;
      if (cleanUsername) {
        if (!isValidUsername(cleanUsername)) {
          throw new ValidationError('Username must be 3-30 characters using letters, numbers, dots, or underscores.');
        }
        const existingUsername = await this.getUserByUsername(cleanUsername);
        if (existingUsername && existingUsername.id !== userData.id) {
          throw new ConflictError(`Username '${cleanUsername}' is already taken.`);
        }
      }

      const [saved] = await db
        .insert(users)
        .values({
          id: userData.id,
          companyId: userData.companyId,
          fullName: userData.fullName,
          username: cleanUsername,
          email: cleanEmail,
          emailVerified: userData.emailVerified ?? true,
          passwordHash: userData.passwordHash,
          salt: userData.salt,
          role: userData.role,
          departmentId: userData.departmentId ?? null,
          branchId: userData.branchId ?? null,
          permissions: userData.permissions,
          status: userData.status || 'active',
          createdAt: userData.createdAt || new Date().toISOString(),
          lastLoginAt: userData.lastLoginAt ?? null,
        })
        .onConflictDoUpdate({
          target: users.email,
          set: {
            fullName: userData.fullName,
            username: cleanUsername,
            emailVerified: userData.emailVerified ?? true,
            passwordHash: userData.passwordHash,
            salt: userData.salt,
            role: userData.role,
            departmentId: userData.departmentId ?? null,
            branchId: userData.branchId ?? null,
            permissions: userData.permissions,
            status: userData.status || 'active',
          },
        })
        .returning();
      return stripPassword(mapUserWithAuth(saved));
    } catch (err) {
      wrapDbError('createUser', err);
    }
  },

  async updateUser(
    userId: string,
    updates: Partial<User & { passwordHash?: string; salt?: string }>,
    companyId?: string
  ): Promise<User | undefined> {
    try {
      await ensureLegacyDataMigrated();
      const setPayload: any = {};
      if (updates.fullName !== undefined) setPayload.fullName = updates.fullName;
      if (updates.username !== undefined) {
        const cleanUsername = normalizeUsername(updates.username);
        if (!isValidUsername(cleanUsername)) {
          throw new ValidationError('Username must be 3-30 characters using letters, numbers, dots, or underscores.');
        }
        const existingUsername = await this.getUserByUsername(cleanUsername);
        if (existingUsername && existingUsername.id !== userId) {
          throw new ConflictError(`Username '${cleanUsername}' is already taken.`);
        }
        setPayload.username = cleanUsername;
      }
      if (updates.email !== undefined) setPayload.email = updates.email.trim().toLowerCase();
      if (updates.emailVerified !== undefined) setPayload.emailVerified = updates.emailVerified;
      if (updates.passwordHash !== undefined) setPayload.passwordHash = updates.passwordHash;
      if (updates.salt !== undefined) setPayload.salt = updates.salt;
      if (updates.role !== undefined) setPayload.role = updates.role;
      if (updates.departmentId !== undefined) setPayload.departmentId = updates.departmentId;
      if (updates.branchId !== undefined) setPayload.branchId = updates.branchId;
      if (updates.preferredBranchId !== undefined) setPayload.preferredBranchId = updates.preferredBranchId;
      if (updates.permissions !== undefined) setPayload.permissions = updates.permissions;
      if (updates.status !== undefined) setPayload.status = updates.status;
      if (updates.lastLoginAt !== undefined) setPayload.lastLoginAt = updates.lastLoginAt;

      const condition = companyId
        ? and(eq(users.id, userId), eq(users.companyId, companyId))
        : eq(users.id, userId);

      const [updated] = await db.update(users).set(setPayload).where(condition).returning();
      return updated ? stripPassword(mapUserWithAuth(updated)) : undefined;
    } catch (err) {
      wrapDbError('updateUser', err);
    }
  },

  async countActiveBranches(companyId: string): Promise<number> {
    await ensureLegacyDataMigrated();
    const rows = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(branches)
      .where(and(eq(branches.companyId, companyId), eq(branches.status, 'active')));
    return Number(rows[0]?.count ?? 0);
  },

  async countActiveWorkers(companyId: string): Promise<number> {
    await ensureLegacyDataMigrated();
    const rows = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(users)
      .where(and(eq(users.companyId, companyId), eq(users.status, 'active')));
    return Number(rows[0]?.count ?? 0);
  },

  async resolveValidPreferredBranch(user: User): Promise<string | null> {
    await ensureLegacyDataMigrated();
    const companyBranches = await db
      .select()
      .from(branches)
      .where(eq(branches.companyId, user.companyId));
    const activeBranches = companyBranches.filter((b) => b.status !== 'inactive');
    const pool = activeBranches.length > 0 ? activeBranches : companyBranches;
    if (pool.length === 0) return null;

    const canAccessBranch = (branchId: string): boolean => {
      if (!pool.some((b) => b.id === branchId)) return false;
      if (user.role === 'admin' || user.permissions?.canAccessAllBranches) return true;
      return !user.branchId || user.branchId === branchId;
    };

    if (user.preferredBranchId && canAccessBranch(user.preferredBranchId)) {
      return user.preferredBranchId;
    }

    const fallback =
      (user.branchId && canAccessBranch(user.branchId) ? user.branchId : null) ||
      pool.find((b) => b.isHeadquarters && canAccessBranch(b.id))?.id ||
      pool.find((b) => canAccessBranch(b.id))?.id ||
      null;

    if (user.preferredBranchId !== fallback) {
      await db
        .update(users)
        .set({ preferredBranchId: fallback })
        .where(and(eq(users.id, user.id), eq(users.companyId, user.companyId)));
    }
    return fallback;
  },

  async deleteEmployee(
    employeeId: string,
    companyId: string,
    adminId: string,
    adminName: string
  ): Promise<{ success: boolean; error?: string }> {
    try {
      await ensureLegacyDataMigrated();
      if (employeeId === adminId) {
        return { success: false, error: 'You cannot delete your own company administrator/owner account.' };
      }

      return await db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(users)
          .where(and(eq(users.id, employeeId), eq(users.companyId, companyId)))
          .limit(1);

        if (!rows[0]) {
          return { success: false, error: 'Employee not found in your company.' };
        }
        const targetUser = rows[0];

        await tx.delete(users).where(and(eq(users.id, employeeId), eq(users.companyId, companyId)));

        await tx.insert(auditLogs).values({
          id: `aud_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
          companyId,
          userId: adminId,
          userName: adminName,
          action: 'EMPLOYEE_DELETED_ACCESS_REVOKED',
          entityType: 'USER',
          entityId: employeeId,
          previousValue: `Employee: ${targetUser.fullName} (${targetUser.email}), Role: ${targetUser.role}`,
          details: `Company owner ${adminName} permanently deleted employee ${targetUser.fullName}. Access immediately revoked and credentials invalidated.`,
          timestamp: new Date().toISOString(),
        });

        return { success: true };
      });
    } catch (err) {
      wrapDbError('deleteEmployee', err);
    }
  },

  // Departments
  async getDepartments(companyId: string): Promise<Department[]> {
    try {
      await ensureLegacyDataMigrated();
      const rows = await db.select().from(departments).where(eq(departments.companyId, companyId));
      return rows.map(mapDepartment);
    } catch (err) {
      wrapDbError('getDepartments', err);
    }
  },

  async createDepartment(dept: Department): Promise<Department> {
    try {
      await ensureLegacyDataMigrated();
      const [saved] = await db
        .insert(departments)
        .values({
          id: dept.id,
          companyId: dept.companyId,
          name: dept.name,
          description: dept.description || '',
          status: dept.status || 'active',
          createdAt: dept.createdAt || new Date().toISOString(),
        })
        .returning();
      return mapDepartment(saved);
    } catch (err) {
      wrapDbError('createDepartment', err);
    }
  },

  async updateDepartment(deptId: string, updates: Partial<Department>, companyId?: string): Promise<Department | undefined> {
    try {
      await ensureLegacyDataMigrated();
      const setPayload: any = {};
      if (updates.name !== undefined) setPayload.name = updates.name;
      if (updates.description !== undefined) setPayload.description = updates.description;
      if (updates.status !== undefined) setPayload.status = updates.status;

      const condition = companyId
        ? and(eq(departments.id, deptId), eq(departments.companyId, companyId))
        : eq(departments.id, deptId);

      const [updated] = await db.update(departments).set(setPayload).where(condition).returning();
      return updated ? mapDepartment(updated) : undefined;
    } catch (err) {
      wrapDbError('updateDepartment', err);
    }
  },

  // Branches
  async getBranches(companyId: string): Promise<Branch[]> {
    try {
      await ensureLegacyDataMigrated();
      const rows = await db
        .select()
        .from(branches)
        .where(eq(branches.companyId, companyId))
        .orderBy(asc(branches.createdAt));
      return rows.map(mapBranch);
    } catch (err) {
      wrapDbError('getBranches', err);
    }
  },

  async createBranch(branch: Branch): Promise<Branch> {
    try {
      await ensureLegacyDataMigrated();
      const cleanName = (branch.name || '').trim();
      const cleanCode = (branch.code || '').trim().toUpperCase();
      const cleanAddress = (branch.address || '').trim();
      const cleanState = (branch.state || '').trim();
      const cleanPhone = (branch.phone || '').trim();

      if (!cleanName || !cleanCode) {
        throw new ValidationError('Branch Name and Branch Code are required.');
      }
      if (isPlaceholderAddress(cleanAddress)) {
        throw new ValidationError(
          'Full Branch Address is required (street, area, and city) and cannot be blank or a generic placeholder.'
        );
      }
      if (!cleanState) {
        throw new ValidationError('Branch State is required.');
      }
      if (!isValidPhoneNumberInput(cleanPhone)) {
        throw new ValidationError('A valid Branch Contact Phone number is required.');
      }

      const [saved] = await db
        .insert(branches)
        .values({
          id: branch.id,
          companyId: branch.companyId,
          name: cleanName,
          code: cleanCode,
          address: cleanAddress,
          state: cleanState,
          phone: cleanPhone,
          isHeadquarters: !!branch.isHeadquarters,
          status: branch.status || 'active',
          createdAt: branch.createdAt || new Date().toISOString(),
        })
        .returning();
      return mapBranch(saved);
    } catch (err) {
      if (err instanceof ValidationError) throw err;
      wrapDbError('createBranch', err);
    }
  },

  async updateBranch(branchId: string, updates: Partial<Branch>, companyId?: string): Promise<Branch | undefined> {
    try {
      await ensureLegacyDataMigrated();
      const condition = companyId
        ? and(eq(branches.id, branchId), eq(branches.companyId, companyId))
        : eq(branches.id, branchId);

      const [existing] = await db.select().from(branches).where(condition).limit(1);
      if (!existing) return undefined;

      const nextName = updates.name !== undefined ? updates.name.trim() : existing.name;
      const nextCode = updates.code !== undefined ? updates.code.trim().toUpperCase() : existing.code;
      const nextAddress = updates.address !== undefined ? updates.address.trim() : existing.address;
      const nextState = updates.state !== undefined ? updates.state.trim() : existing.state;
      const nextPhone = updates.phone !== undefined ? updates.phone.trim() : existing.phone;

      if (!nextName || !nextCode) {
        throw new ValidationError('Branch Name and Branch Code are required.');
      }
      if (updates.address !== undefined && isPlaceholderAddress(nextAddress)) {
        throw new ValidationError(
          'Full Branch Address is required (street, area, and city) and cannot be blank or a generic placeholder.'
        );
      }
      if (!nextState) {
        throw new ValidationError('Branch State is required.');
      }
      if (updates.phone !== undefined && !isValidPhoneNumberInput(nextPhone)) {
        throw new ValidationError('A valid Branch Contact Phone number is required.');
      }

      const setPayload: any = {};
      if (updates.name !== undefined) setPayload.name = nextName;
      if (updates.code !== undefined) setPayload.code = nextCode;
      if (updates.address !== undefined) setPayload.address = nextAddress;
      if (updates.state !== undefined) setPayload.state = nextState;
      if (updates.phone !== undefined) setPayload.phone = nextPhone;
      if (updates.isHeadquarters !== undefined) setPayload.isHeadquarters = !!updates.isHeadquarters;
      if (updates.status !== undefined) setPayload.status = updates.status;

      if (Object.keys(setPayload).length === 0) {
        return mapBranch(existing);
      }

      const [updated] = await db.update(branches).set(setPayload).where(condition).returning();
      return updated ? mapBranch(updated) : undefined;
    } catch (err) {
      if (err instanceof ValidationError) throw err;
      wrapDbError('updateBranch', err);
    }
  },

  async deleteBranch(
    branchId: string,
    companyId: string,
    adminId: string,
    adminName: string
  ): Promise<{ success: boolean; error?: string }> {
    try {
      await ensureLegacyDataMigrated();
      return await db.transaction(async (tx) => {
        const companyBranches = await tx.select().from(branches).where(eq(branches.companyId, companyId));
        const targetBranch = companyBranches.find((b) => b.id === branchId);
        if (!targetBranch) {
          return { success: false, error: 'Branch not found in your company.' };
        }
        if (companyBranches.length <= 1) {
          return { success: false, error: 'Cannot delete the only remaining branch terminal for your company.' };
        }

        const remainingBranch = companyBranches.find((b) => b.id !== branchId);
        if (remainingBranch) {
          await tx
            .update(users)
            .set({ branchId: remainingBranch.id })
            .where(and(eq(users.companyId, companyId), eq(users.branchId, branchId)));
        }

        await tx.delete(branches).where(and(eq(branches.id, branchId), eq(branches.companyId, companyId)));

        await tx.insert(auditLogs).values({
          id: `aud_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
          companyId,
          userId: adminId,
          userName: adminName,
          action: 'BRANCH_DELETED',
          entityType: 'BRANCH',
          entityId: branchId,
          previousValue: `Branch: ${targetBranch.name} (${targetBranch.code})`,
          details: `Company owner ${adminName} deleted branch ${targetBranch.name}. Existing employee assignments transferred to ${remainingBranch?.name || 'main station'}. Historical consignments preserved.`,
          timestamp: new Date().toISOString(),
        });

        return { success: true };
      });
    } catch (err) {
      wrapDbError('deleteBranch', err);
    }
  },

  // Policy Acceptance Records
  async recordPolicyAcceptance(record: {
    userId: string;
    companyId: string;
    documentType: 'terms_of_service' | 'privacy_policy';
    documentName: string;
    version: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<PolicyAcceptanceRecord> {
    try {
      await ensureLegacyDataMigrated();
      const [saved] = await db
        .insert(policyAcceptances)
        .values({
          id: `acc_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
          userId: record.userId,
          companyId: record.companyId,
          documentType: record.documentType,
          documentName: record.documentName,
          version: record.version,
          acceptedAt: new Date().toISOString(),
          ipAddress: record.ipAddress || '',
          userAgent: record.userAgent || '',
        })
        .returning();
      return mapPolicyAcceptance(saved);
    } catch (err) {
      wrapDbError('recordPolicyAcceptance', err);
    }
  },

  async getPolicyAcceptances(userId: string): Promise<PolicyAcceptanceRecord[]> {
    try {
      await ensureLegacyDataMigrated();
      const rows = await db.select().from(policyAcceptances).where(eq(policyAcceptances.userId, userId));
      return rows.map(mapPolicyAcceptance);
    } catch (err) {
      wrapDbError('getPolicyAcceptances', err);
    }
  },

  async checkUserPolicyAcceptance(userId: string): Promise<{
    needsAcceptance: boolean;
    pendingTerms: boolean;
    pendingPrivacy: boolean;
    currentTermsVersion: string;
    currentPrivacyVersion: string;
    history: PolicyAcceptanceRecord[];
  }> {
    try {
      await ensureLegacyDataMigrated();
      const userRecords = await this.getPolicyAcceptances(userId);
      const hasCurrentTerms = userRecords.some(
        (r) => r.documentType === 'terms_of_service' && r.version === CURRENT_POLICY_VERSIONS.terms_of_service
      );
      const hasCurrentPrivacy = userRecords.some(
        (r) => r.documentType === 'privacy_policy' && r.version === CURRENT_POLICY_VERSIONS.privacy_policy
      );

      return {
        needsAcceptance: !hasCurrentTerms || !hasCurrentPrivacy,
        pendingTerms: !hasCurrentTerms,
        pendingPrivacy: !hasCurrentPrivacy,
        currentTermsVersion: CURRENT_POLICY_VERSIONS.terms_of_service,
        currentPrivacyVersion: CURRENT_POLICY_VERSIONS.privacy_policy,
        history: userRecords,
      };
    } catch (err) {
      wrapDbError('checkUserPolicyAcceptance', err);
    }
  },

  // Drivers
  async getDrivers(companyId: string): Promise<Driver[]> {
    try {
      await ensureLegacyDataMigrated();
      const rows = await db.select().from(drivers).where(eq(drivers.companyId, companyId));
      return rows.map(mapDriver);
    } catch (err) {
      wrapDbError('getDrivers', err);
    }
  },

  async createDriver(driver: Driver): Promise<Driver> {
    try {
      await ensureLegacyDataMigrated();
      const cleanMotor = driver.motorNumber ? driver.motorNumber.trim().toUpperCase() : null;
      const [saved] = await db
        .insert(drivers)
        .values({
          id: driver.id,
          companyId: driver.companyId,
          fullName: driver.fullName,
          phoneNumber: driver.phoneNumber || '',
          motorNumber: cleanMotor,
          licenseNumber: driver.licenseNumber ?? null,
          notes: driver.notes ?? null,
          createdAt: driver.createdAt || new Date().toISOString(),
        })
        .returning();
      return mapDriver(saved);
    } catch (err) {
      wrapDbError('createDriver', err);
    }
  },

  async lookupDriverByMotorNumber(
    companyId: string,
    motorNumber: string
  ): Promise<{ matched: boolean; driver: Driver | null; source?: 'driver_record' | 'fleet_vehicle' }> {
    try {
      await ensureLegacyDataMigrated();
      const cleanMotor = motorNumber.trim().toUpperCase();
      if (!cleanMotor) {
        throw new ValidationError('Please enter a motor number to check.');
      }

      // 1. Primary lookup against company's registered drivers table by motor_number
      const matchedDrivers = await db
        .select()
        .from(drivers)
        .where(
          and(
            eq(drivers.companyId, companyId),
            eq(sql`UPPER(TRIM(${drivers.motorNumber}))`, cleanMotor)
          )
        )
        .limit(1);

      if (matchedDrivers[0]) {
        return {
          matched: true,
          driver: mapDriver(matchedDrivers[0]),
          source: 'driver_record',
        };
      }

      // 2. Fallback lookup for pre-existing fleet vehicle records linked to a driver within the same company
      const matchedVehicles = await db
        .select()
        .from(vehicles)
        .where(
          and(
            eq(vehicles.companyId, companyId),
            eq(sql`UPPER(TRIM(${vehicles.vehicleNumber}))`, cleanMotor)
          )
        )
        .limit(1);

      if (matchedVehicles[0]?.driverId) {
        const linkedDriverRows = await db
          .select()
          .from(drivers)
          .where(and(eq(drivers.companyId, companyId), eq(drivers.id, matchedVehicles[0].driverId)))
          .limit(1);

        if (linkedDriverRows[0]) {
          const mapped = mapDriver(linkedDriverRows[0]);
          if (!mapped.motorNumber) {
            mapped.motorNumber = cleanMotor;
          }
          return {
            matched: true,
            driver: mapped,
            source: 'fleet_vehicle',
          };
        }
      }

      return { matched: false, driver: null };
    } catch (err) {
      wrapDbError('lookupDriverByMotorNumber', err);
    }
  },

  async registerCompanyDriver(
    companyId: string,
    payload: { fullName: string; phoneNumber: string; motorNumber: string }
  ): Promise<{ driver: Driver; vehicle: Vehicle }> {
    try {
      await ensureLegacyDataMigrated();
      const cleanName = payload.fullName.trim();
      const cleanPhone = payload.phoneNumber.trim();
      const cleanMotor = payload.motorNumber.trim().toUpperCase();

      if (!cleanName || !cleanPhone || !cleanMotor) {
        throw new ValidationError("Driver's name, phone number, and motor number are all required.");
      }

      const vCheck = isValidVehicleNumber(cleanMotor);
      if (!vCheck.valid) {
        throw new ValidationError(vCheck.error || 'Please enter a valid motor number.');
      }

      // Check existing driver holding this motor number in the same company
      const motorMatches = await db
        .select()
        .from(drivers)
        .where(
          and(
            eq(drivers.companyId, companyId),
            eq(sql`UPPER(TRIM(${drivers.motorNumber}))`, cleanMotor)
          )
        )
        .limit(1);

      if (motorMatches[0]) {
        if (motorMatches[0].fullName.trim().toLowerCase() !== cleanName.toLowerCase()) {
          throw new ConflictError(
            `Motor number ${cleanMotor} is already registered to ${motorMatches[0].fullName}. Choose another motor number or update that driver record.`
          );
        }

        const [updated] = await db
          .update(drivers)
          .set({
            fullName: cleanName,
            phoneNumber: cleanPhone,
            motorNumber: cleanMotor,
          })
          .where(eq(drivers.id, motorMatches[0].id))
          .returning();

        const driver = mapDriver(updated);
        const vehicle = await this.findOrCreateVehicle(companyId, cleanMotor, driver.id);
        return { driver, vehicle };
      }

      // Prevent duplicate driver rows when the same driver already exists without a conflicting motor number
      const nameMatches = await db
        .select()
        .from(drivers)
        .where(and(eq(drivers.companyId, companyId), eq(sql`LOWER(${drivers.fullName})`, cleanName.toLowerCase())))
        .limit(1);

      let driver: Driver;
      if (nameMatches[0] && (!nameMatches[0].motorNumber || nameMatches[0].motorNumber.trim().toUpperCase() === cleanMotor)) {
        const [updated] = await db
          .update(drivers)
          .set({
            fullName: cleanName,
            phoneNumber: cleanPhone,
            motorNumber: cleanMotor,
          })
          .where(eq(drivers.id, nameMatches[0].id))
          .returning();
        driver = mapDriver(updated);
      } else {
        const [created] = await db
          .insert(drivers)
          .values({
            id: `drv_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
            companyId,
            fullName: cleanName,
            phoneNumber: cleanPhone,
            motorNumber: cleanMotor,
            createdAt: new Date().toISOString(),
          })
          .returning();
        driver = mapDriver(created);
      }

      // Ensure fleet vehicle record exists and links cleanly to this driver
      const existingVeh = await db
        .select()
        .from(vehicles)
        .where(and(eq(vehicles.companyId, companyId), eq(sql`UPPER(TRIM(${vehicles.vehicleNumber}))`, cleanMotor)))
        .limit(1);

      let vehicle: Vehicle;
      if (existingVeh[0]) {
        if (!existingVeh[0].driverId) {
          const [updVeh] = await db
            .update(vehicles)
            .set({ driverId: driver.id })
            .where(eq(vehicles.id, existingVeh[0].id))
            .returning();
          vehicle = mapVehicle(updVeh);
        } else {
          vehicle = mapVehicle(existingVeh[0]);
        }
      } else {
        vehicle = await this.findOrCreateVehicle(companyId, cleanMotor, driver.id);
      }

      return { driver, vehicle };
    } catch (err) {
      wrapDbError('registerCompanyDriver', err);
    }
  },

  async updateCompanyDriver(
    companyId: string,
    driverId: string,
    payload: { fullName: string; phoneNumber: string; motorNumber?: string }
  ): Promise<Driver> {
    try {
      await ensureLegacyDataMigrated();
      const existingRows = await db
        .select()
        .from(drivers)
        .where(and(eq(drivers.id, driverId), eq(drivers.companyId, companyId)))
        .limit(1);

      if (!existingRows[0]) {
        throw new ValidationError('Driver record not found for your company.', 404);
      }

      const cleanName = payload.fullName.trim();
      const cleanPhone = payload.phoneNumber.trim();
      const cleanMotor = payload.motorNumber !== undefined ? payload.motorNumber.trim().toUpperCase() : (existingRows[0].motorNumber || '');

      if (!cleanName || !cleanPhone) {
        throw new ValidationError("Driver's name and phone number are required.");
      }

      if (cleanMotor) {
        const vCheck = isValidVehicleNumber(cleanMotor);
        if (!vCheck.valid) {
          throw new ValidationError(vCheck.error || 'Please enter a valid motor number.');
        }

        const collision = await db
          .select()
          .from(drivers)
          .where(
            and(
              eq(drivers.companyId, companyId),
              ne(drivers.id, driverId),
              eq(sql`UPPER(TRIM(${drivers.motorNumber}))`, cleanMotor)
            )
          )
          .limit(1);

        if (collision[0]) {
          throw new ConflictError(`Motor number ${cleanMotor} is already registered to ${collision[0].fullName}.`);
        }
      }

      const [updated] = await db
        .update(drivers)
        .set({
          fullName: cleanName,
          phoneNumber: cleanPhone,
          motorNumber: cleanMotor || null,
        })
        .where(and(eq(drivers.id, driverId), eq(drivers.companyId, companyId)))
        .returning();

      if (cleanMotor) {
        await this.findOrCreateVehicle(companyId, cleanMotor, driverId);
      }

      return mapDriver(updated);
    } catch (err) {
      wrapDbError('updateCompanyDriver', err);
    }
  },

  async findOrCreateDriver(
    companyId: string,
    fullName: string,
    phoneNumber: string,
    motorNumber?: string
  ): Promise<Driver> {
    try {
      await ensureLegacyDataMigrated();
      const cleanName = fullName.trim();
      const cleanPhone = phoneNumber.trim();
      const cleanMotor = motorNumber ? motorNumber.trim().toUpperCase() : '';

      const candidateRows = await db
        .select()
        .from(drivers)
        .where(
          and(
            eq(drivers.companyId, companyId),
            cleanMotor
              ? or(
                  eq(sql`LOWER(${drivers.fullName})`, cleanName.toLowerCase()),
                  eq(sql`UPPER(TRIM(${drivers.motorNumber}))`, cleanMotor)
                )!
              : eq(sql`LOWER(${drivers.fullName})`, cleanName.toLowerCase())
          )
        );

      const byMotor = cleanMotor
        ? candidateRows.find((r) => (r.motorNumber || '').trim().toUpperCase() === cleanMotor)
        : undefined;
      const byName = candidateRows.find((r) => r.fullName.trim().toLowerCase() === cleanName.toLowerCase());

      // Exact match on both motor number and driver name, or exact name match
      const matchedRow =
        byMotor && byMotor.fullName.trim().toLowerCase() === cleanName.toLowerCase()
          ? byMotor
          : byName;

      if (matchedRow) {
        const patch: Partial<typeof drivers.$inferInsert> = {};
        if (cleanPhone && matchedRow.phoneNumber !== cleanPhone) {
          patch.phoneNumber = cleanPhone;
        }
        if (cleanMotor && !matchedRow.motorNumber && !byMotor) {
          patch.motorNumber = cleanMotor;
        }
        if (Object.keys(patch).length > 0) {
          const [updated] = await db
            .update(drivers)
            .set(patch)
            .where(eq(drivers.id, matchedRow.id))
            .returning();
          return mapDriver(updated);
        }
        return mapDriver(matchedRow);
      }

      const [created] = await db
        .insert(drivers)
        .values({
          id: `drv_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
          companyId,
          fullName: cleanName,
          phoneNumber: cleanPhone,
          motorNumber: cleanMotor && !byMotor ? cleanMotor : null,
          createdAt: new Date().toISOString(),
        })
        .returning();
      return mapDriver(created);
    } catch (err) {
      wrapDbError('findOrCreateDriver', err);
    }
  },

  // Vehicles
  async getVehicles(companyId: string): Promise<Vehicle[]> {
    try {
      await ensureLegacyDataMigrated();
      const rows = await db.select().from(vehicles).where(eq(vehicles.companyId, companyId));
      return rows.map(mapVehicle);
    } catch (err) {
      wrapDbError('getVehicles', err);
    }
  },

  async createVehicle(vehicle: Vehicle): Promise<Vehicle> {
    try {
      await ensureLegacyDataMigrated();
      const [saved] = await db
        .insert(vehicles)
        .values({
          id: vehicle.id,
          companyId: vehicle.companyId,
          vehicleNumber: vehicle.vehicleNumber.trim().toUpperCase(),
          vehicleType: vehicle.vehicleType || 'Commercial Bus / Van',
          driverId: vehicle.driverId ?? null,
          notes: vehicle.notes ?? null,
          createdAt: vehicle.createdAt || new Date().toISOString(),
        })
        .returning();
      return mapVehicle(saved);
    } catch (err) {
      wrapDbError('createVehicle', err);
    }
  },

  async findOrCreateVehicle(companyId: string, vehicleNumber: string, driverId?: string, vehicleType?: string): Promise<Vehicle> {
    try {
      await ensureLegacyDataMigrated();
      const cleanNum = vehicleNumber.trim().toUpperCase();
      const existingRows = await db
        .select()
        .from(vehicles)
        .where(and(eq(vehicles.companyId, companyId), eq(sql`UPPER(${vehicles.vehicleNumber})`, cleanNum)))
        .limit(1);

      if (existingRows[0]) {
        const patch: any = {};
        if (driverId && !existingRows[0].driverId) patch.driverId = driverId;
        if (vehicleType && existingRows[0].vehicleType !== vehicleType) patch.vehicleType = vehicleType;
        if (Object.keys(patch).length > 0) {
          const [updated] = await db
            .update(vehicles)
            .set(patch)
            .where(eq(vehicles.id, existingRows[0].id))
            .returning();
          return mapVehicle(updated);
        }
        return mapVehicle(existingRows[0]);
      }

      const [created] = await db
        .insert(vehicles)
        .values({
          id: `veh_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
          companyId,
          vehicleNumber: cleanNum,
          vehicleType: vehicleType || 'Commercial Bus / Van',
          driverId: driverId ?? null,
          createdAt: new Date().toISOString(),
        })
        .returning();
      return mapVehicle(created);
    } catch (err) {
      wrapDbError('findOrCreateVehicle', err);
    }
  },

  // Consignments
  async getConsignments(
    companyId: string,
    options?: { branchId?: string; search?: string; status?: string; limit?: number; offset?: number }
  ): Promise<Consignment[]> {
    try {
      await ensureLegacyDataMigrated();
      const conditions = [eq(consignments.companyId, companyId)];
      if (options?.branchId && options.branchId !== 'all') {
        conditions.push(eq(consignments.branchId, options.branchId));
      }
      if (options?.status && options.status !== 'all') {
        conditions.push(eq(consignments.status, options.status));
      }
      if (options?.search && options.search.trim()) {
        const pattern = `%${options.search.trim()}%`;
        conditions.push(
          or(
            ilike(consignments.code, pattern),
            ilike(consignments.senderName, pattern),
            ilike(consignments.senderPhone, pattern),
            ilike(consignments.receiverName, pattern),
            ilike(consignments.receiverPhone, pattern),
            ilike(consignments.driverName, pattern),
            ilike(consignments.driverPhone, pattern),
            ilike(consignments.vehicleNumber, pattern),
            ilike(consignments.fromCity, pattern),
            ilike(consignments.toCity, pattern),
            ilike(consignments.storageLocation, pattern),
            ilike(consignments.description, pattern)
          )!
        );
      }

      const baseQuery = db
        .select()
        .from(consignments)
        .where(and(...conditions))
        .orderBy(desc(consignments.createdAt));

      const hasLimit = typeof options?.limit === 'number' && options.limit > 0;
      const hasOffset = typeof options?.offset === 'number' && options.offset >= 0;

      const rows = hasLimit
        ? await baseQuery.limit(Math.min(500, options!.limit!)).offset(hasOffset ? options!.offset! : 0)
        : await baseQuery;

      return rows.map(mapConsignment);
    } catch (err) {
      wrapDbError('getConsignments', err);
    }
  },

  async getConsignmentById(id: string, companyId?: string): Promise<Consignment | undefined> {
    try {
      await ensureLegacyDataMigrated();
      const condition = companyId
        ? and(eq(consignments.id, id), eq(consignments.companyId, companyId))
        : eq(consignments.id, id);
      const rows = await db.select().from(consignments).where(condition).limit(1);
      return rows[0] ? mapConsignment(rows[0]) : undefined;
    } catch (err) {
      wrapDbError('getConsignmentById', err);
    }
  },

  async getConsignmentByCode(code: string, companyId: string): Promise<Consignment | undefined> {
    try {
      await ensureLegacyDataMigrated();
      const clean = code.trim().toUpperCase();
      const rows = await db
        .select()
        .from(consignments)
        .where(and(eq(consignments.companyId, companyId), eq(sql`UPPER(${consignments.code})`, clean)))
        .limit(1);
      return rows[0] ? mapConsignment(rows[0]) : undefined;
    } catch (err) {
      wrapDbError('getConsignmentByCode', err);
    }
  },

  async generateUniqueCode(_companyId?: string, parcelCount: number = 1): Promise<string> {
    try {
      await ensureLegacyDataMigrated();

      // Fast path: generate a batch of 8 candidate codes in memory and verify all 8
      // in a single parallel indexed B-tree lookup instead of scanning full tables.
      const candidateSet = new Set<string>();
      while (candidateSet.size < 8) {
        candidateSet.add(generateConsignmentCode(candidateSet, parcelCount));
      }
      const candidates = Array.from(candidateSet);

      const [takenConsignments, takenDeleted] = await Promise.all([
        db.select({ code: consignments.code }).from(consignments).where(inArray(consignments.code, candidates)),
        db.select({ code: deletedWaybillCodes.code }).from(deletedWaybillCodes).where(inArray(deletedWaybillCodes.code, candidates)),
      ]);

      const taken = new Set<string>([
        ...takenConsignments.map((c) => c.code.toUpperCase()),
        ...takenDeleted.map((d) => d.code.toUpperCase()),
      ]);

      const available = candidates.find((c) => !taken.has(c.toUpperCase()));
      if (available) {
        return available;
      }

      // Rare fallback if all 8 random Tier-1 candidates collided
      const [activeCodes, deletedCodes] = await Promise.all([
        db.select({ code: consignments.code }).from(consignments),
        db.select({ code: deletedWaybillCodes.code }).from(deletedWaybillCodes),
      ]);
      const existing = new Set<string>([
        ...activeCodes.map((c) => c.code.toUpperCase()),
        ...deletedCodes.map((d) => d.code.toUpperCase()),
      ]);
      return generateConsignmentCode(existing, parcelCount);
    } catch (err) {
      wrapDbError('generateUniqueCode', err);
    }
  },

  async createConsignment(
    data: Omit<Consignment, 'id' | 'code' | 'collectedCount' | 'remainingCount' | 'createdAt' | 'updatedAt'> & {
      customCode?: string;
      saveDriverToFleet?: boolean;
    }
  ): Promise<{ success: boolean; consignment?: Consignment; driver?: Driver; vehicle?: Vehicle; error?: string }> {
    try {
      await ensureLegacyDataMigrated();
      const vNum = (data.vehicleNumber || '').trim().toUpperCase();
      if (vNum) {
        const vehicleValidation = isValidVehicleNumber(vNum);
        if (!vehicleValidation.valid) {
          return { success: false, error: vehicleValidation.error || 'Invalid vehicle number' };
        }
      }

      const parcelCount = Math.max(1, Number(data.parcelCount) || 1);
      const rawCustomCode = data.customCode ? data.customCode.trim().toUpperCase() : '';
      // Never persist temporary offline references (e.g. TEMP-3575) as permanent waybill codes.
      const customCode = rawCustomCode.startsWith('TEMP-') ? '' : rawCustomCode;
      const cleanDriverName = (data.driverName || '').trim();
      const cleanDriverPhone = (data.driverPhone || '').trim();
      const shouldSaveDriver = data.saveDriverToFleet !== false;

      // Roundtrip 1 (all parallel): validate/generate code, look up optional driver & vehicle, and optional fallback branch
      const driverQuery =
        cleanDriverName || vNum
          ? db
              .select()
              .from(drivers)
              .where(
                and(
                  eq(drivers.companyId, data.companyId),
                  cleanDriverName && vNum
                    ? or(
                        eq(sql`UPPER(TRIM(${drivers.motorNumber}))`, vNum),
                        eq(sql`LOWER(${drivers.fullName})`, cleanDriverName.toLowerCase())
                      )!
                    : vNum
                    ? eq(sql`UPPER(TRIM(${drivers.motorNumber}))`, vNum)
                    : eq(sql`LOWER(${drivers.fullName})`, cleanDriverName.toLowerCase())
                )
              )
          : Promise.resolve([] as Array<typeof drivers.$inferSelect>);

      const vehicleQuery = vNum
        ? db
            .select()
            .from(vehicles)
            .where(and(eq(vehicles.companyId, data.companyId), eq(sql`UPPER(${vehicles.vehicleNumber})`, vNum)))
            .limit(1)
        : Promise.resolve([] as Array<typeof vehicles.$inferSelect>);

      const [codeOrError, candidateDriverRows, existingVehicleRows, fallbackBranchRows] = await Promise.all([
        (async (): Promise<{ code?: string; error?: string }> => {
          if (!customCode) {
            return { code: await this.generateUniqueCode(data.companyId, parcelCount) };
          }
          const [existingRow, deletedRow] = await Promise.all([
            db
              .select({ id: consignments.id })
              .from(consignments)
              .where(eq(sql`UPPER(${consignments.code})`, customCode))
              .limit(1),
            db
              .select({ code: deletedWaybillCodes.code })
              .from(deletedWaybillCodes)
              .where(eq(sql`UPPER(${deletedWaybillCodes.code})`, customCode))
              .limit(1),
          ]);
          if (existingRow[0] || deletedRow[0]) {
            return {
              error: `Consignment code '${customCode}' already exists or has been permanently registered in the STOQWISE network.`,
            };
          }
          return { code: customCode };
        })(),
        driverQuery,
        vehicleQuery,
        data.branchId
          ? Promise.resolve([] as Array<{ id: string }>)
          : db.select({ id: branches.id }).from(branches).where(eq(branches.companyId, data.companyId)).limit(1),
      ]);

      if (codeOrError.error || !codeOrError.code) {
        return { success: false, error: codeOrError.error || 'Unable to assign consignment code.' };
      }

      let code = codeOrError.code;
      const resolvedBranchId = data.branchId || fallbackBranchRows[0]?.id || '';
      const now = new Date().toISOString();
      const randSuffix = Math.floor(Math.random() * 10000);

      // Prepare driver resolution only when driver info or matching motor number exists
      const byMotor = vNum ? candidateDriverRows.find((r) => (r.motorNumber || '').trim().toUpperCase() === vNum) : undefined;
      const byName = cleanDriverName
        ? candidateDriverRows.find((r) => r.fullName.trim().toLowerCase() === cleanDriverName.toLowerCase())
        : undefined;
      const existingDriver =
        byMotor && (!cleanDriverName || byMotor.fullName.trim().toLowerCase() === cleanDriverName.toLowerCase())
          ? byMotor
          : byName;

      let driverRecord: Driver | undefined;
      let driverPromise: Promise<unknown> = Promise.resolve();

      if (existingDriver) {
        const patch: Partial<typeof drivers.$inferInsert> = {};
        if (cleanDriverPhone && existingDriver.phoneNumber !== cleanDriverPhone) {
          patch.phoneNumber = cleanDriverPhone;
        }
        if (vNum && !existingDriver.motorNumber && !byMotor) {
          patch.motorNumber = vNum;
        }
        if (Object.keys(patch).length > 0) {
          driverRecord = mapDriver({ ...existingDriver, ...patch });
          driverPromise = db.update(drivers).set(patch).where(eq(drivers.id, existingDriver.id));
        } else {
          driverRecord = mapDriver(existingDriver);
        }
      } else if (shouldSaveDriver && cleanDriverName) {
        const newDriverId = `drv_${Date.now()}_${randSuffix}`;
        const newDriverRow = {
          id: newDriverId,
          companyId: data.companyId,
          fullName: cleanDriverName,
          phoneNumber: cleanDriverPhone,
          motorNumber: vNum && !byMotor ? vNum : null,
          licenseNumber: null,
          notes: null,
          createdAt: now,
        };
        driverRecord = mapDriver(newDriverRow);
        driverPromise = db.insert(drivers).values(newDriverRow);
      }

      // Prepare vehicle upsert only when a vehicle number is entered
      const existingVehicle = existingVehicleRows[0];
      let vehicleRecord: Vehicle | undefined;
      let vehiclePromise: Promise<unknown> = Promise.resolve();
      if (vNum) {
        if (existingVehicle) {
          if (driverRecord && !existingVehicle.driverId) {
            vehicleRecord = mapVehicle({ ...existingVehicle, driverId: driverRecord.id });
            vehiclePromise = db
              .update(vehicles)
              .set({ driverId: driverRecord.id })
              .where(eq(vehicles.id, existingVehicle.id));
          } else {
            vehicleRecord = mapVehicle(existingVehicle);
          }
        } else if (shouldSaveDriver || driverRecord) {
          const newVehicleId = `veh_${Date.now()}_${randSuffix}`;
          const newVehicleRow = {
            id: newVehicleId,
            companyId: data.companyId,
            vehicleNumber: vNum,
            vehicleType: 'Commercial Bus / Van',
            driverId: driverRecord ? driverRecord.id : null,
            notes: null,
            createdAt: now,
          };
          vehicleRecord = mapVehicle(newVehicleRow);
          vehiclePromise = db.insert(vehicles).values(newVehicleRow);
        }
      }

      const effectiveDriverName = cleanDriverName || driverRecord?.fullName || '';
      const effectiveDriverPhone = cleanDriverPhone || driverRecord?.phoneNumber || '';
      const waybillPaidAt = data.waybillPaymentStatus === 'paid' ? (data.waybillPaidAt || now) : null;
      const storekeepingPaidAt = data.storekeepingPaymentStatus === 'paid' ? (data.storekeepingPaidAt || now) : null;

      const id = `cng_${Date.now()}_${randSuffix}`;
      const insertConsignment = async (assignedCode: string) => {
        const [saved] = await db
          .insert(consignments)
          .values({
            id,
            companyId: data.companyId,
            companyCode: data.companyCode ?? null,
            code: assignedCode,
            fromCity: data.fromCity ? data.fromCity.trim() || null : null,
            toCity: data.toCity ? data.toCity.trim() || null : null,
            senderName: data.senderName ? data.senderName.trim() : 'Walk-in Sender',
            senderPhone: data.senderPhone ? data.senderPhone.trim() : '',
            receiverName: data.receiverName ? data.receiverName.trim() : 'Unspecified Receiver',
            receiverPhone: data.receiverPhone ? data.receiverPhone.trim() : '',
            driverId: driverRecord?.id ?? null,
            driverName: effectiveDriverName || null,
            driverPhone: effectiveDriverPhone || null,
            vehicleId: vehicleRecord?.id ?? null,
            vehicleNumber: vNum || null,
            branchId: resolvedBranchId,
            originBranchId: data.originBranchId || resolvedBranchId || null,
            destinationBranchId: data.destinationBranchId || null,
            departmentId: data.departmentId ?? null,
            registeredByUserId: data.registeredByUserId,
            registeredByName: data.registeredByName,
            isCustomerInitiated: !!data.isCustomerInitiated,
            parcelCount,
            collectedCount: 0,
            remainingCount: parcelCount,
            status: data.isDamaged ? 'damaged' : data.status || 'in_storage',
            storageLocation: data.storageLocation || 'Storehouse Floor',
            description: data.description || '',
            photos: data.photos || [],
            isDamaged: !!data.isDamaged,
            damageNotes: data.damageNotes ?? null,
            damagePhotos: data.damagePhotos || [],
            receivedAt: data.receivedAt || now,
            waybillPaymentStatus: data.waybillPaymentStatus ?? null,
            waybillPrice: data.waybillPrice ?? null,
            waybillPaidAt,
            storekeepingPaymentStatus: data.storekeepingPaymentStatus ?? null,
            storekeepingPrice: data.storekeepingPrice ?? null,
            storekeepingPaidAt,
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        return saved;
      };

      const insertAuditPromise = (assignedCode: string) =>
        db.insert(auditLogs).values({
          id: `aud_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
          companyId: data.companyId,
          userId: data.registeredByUserId,
          userName: data.registeredByName,
          action: 'CONSIGNMENT_REGISTERED',
          entityType: 'CONSIGNMENT',
          entityId: id,
          newValue: `Code: ${assignedCode}, Receiver: ${data.receiverName ? data.receiverName.trim() : 'Unspecified'}, Parcels: ${parcelCount}`,
          details: `Registered at branch ${resolvedBranchId} by ${data.registeredByName}`,
          timestamp: now,
        });

      // Roundtrip 2 (all parallel): persist consignment, driver, vehicle, and audit log together
      let savedConsignment: typeof consignments.$inferSelect;
      try {
        const [saved] = await Promise.all([
          insertConsignment(code),
          driverPromise,
          vehiclePromise,
        ]);
        savedConsignment = saved;
      } catch (insertErr: any) {
        // Retry once if auto-generated code collided under concurrent load
        if (!customCode && insertErr?.code === '23505') {
          code = await this.generateUniqueCode(data.companyId, parcelCount);
          const [saved] = await Promise.all([
            insertConsignment(code),
            driverPromise,
            vehiclePromise,
          ]);
          savedConsignment = saved;
        } else {
          throw insertErr;
        }
      }

      const mappedConsignment = mapConsignment(savedConsignment);
      void insertAuditPromise(code).catch((err) => {
        console.error('Background consignment post-registration audit failed:', err);
      });

      return {
        success: true,
        consignment: mappedConsignment,
        driver: driverRecord,
        vehicle: vehicleRecord,
      };
    } catch (err) {
      wrapDbError('createConsignment', err);
    }
  },

  async updateConsignment(
    id: string,
    companyId: string,
    updates: Partial<Consignment>,
    userId: string,
    userName: string
  ): Promise<{ success: boolean; consignment?: Consignment; error?: string }> {
    try {
      await ensureLegacyDataMigrated();
      const current = await this.getConsignmentById(id, companyId);
      if (!current) {
        return { success: false, error: 'Consignment not found' };
      }

      if (updates.vehicleNumber && updates.vehicleNumber.trim() && updates.vehicleNumber !== current.vehicleNumber) {
        const vVal = isValidVehicleNumber(updates.vehicleNumber);
        if (!vVal.valid) {
          return { success: false, error: vVal.error };
        }
      }

      const newParcelCount = updates.parcelCount !== undefined ? Number(updates.parcelCount) : current.parcelCount;
      const newCollected = current.collectedCount;
      if (newParcelCount < newCollected) {
        return {
          success: false,
          error: `Parcel count cannot be lower than the already collected quantity (${newCollected})`,
        };
      }
      const newRemaining = newParcelCount - newCollected;

      let newStatus: ParcelStatus = current.status;
      if (newRemaining === 0) {
        newStatus = 'collected';
      } else if (newCollected > 0) {
        newStatus = 'partially_collected';
      } else if (current.isDamaged || updates.isDamaged) {
        newStatus = 'damaged';
      } else {
        newStatus = 'in_storage';
      }

      const now = new Date().toISOString();
      const setPayload: any = {
        parcelCount: newParcelCount,
        remainingCount: newRemaining,
        status: updates.status || newStatus,
        updatedAt: now,
      };

      const editableFields: (keyof Consignment)[] = [
        'fromCity', 'toCity', 'senderName', 'senderPhone', 'receiverName', 'receiverPhone',
        'driverId', 'driverName', 'driverPhone', 'vehicleId', 'vehicleNumber', 'branchId',
        'originBranchId', 'destinationBranchId', 'departmentId', 'storageLocation', 'description',
        'photos', 'isDamaged', 'damageNotes', 'damagePhotos', 'dispatchedAt', 'arrivalConfirmedAt',
        'verifiedByUserId', 'verifiedByName', 'receivedByUserId', 'receivedByName', 'receivedAt',
        'waybillPaymentStatus', 'waybillPrice', 'waybillPaidAt',
        'storekeepingPaymentStatus', 'storekeepingPrice', 'storekeepingPaidAt',
      ];

      const changes: string[] = [];
      for (const field of editableFields) {
        const nextVal = (updates as any)[field];
        if (nextVal !== undefined) {
          const prevNorm = (current as any)[field] ?? null;
          const nextNorm = nextVal ?? null;
          if (JSON.stringify(prevNorm) !== JSON.stringify(nextNorm)) {
            changes.push(`${field}: ${prevNorm ?? 'none'} -> ${nextNorm ?? 'cleared'}`);
            setPayload[field] = nextNorm;
          }
        }
      }

      if (updates.waybillPaymentStatus === 'paid' && current.waybillPaymentStatus !== 'paid' && !updates.waybillPaidAt) {
        setPayload.waybillPaidAt = current.waybillPaidAt || now;
      } else if (updates.waybillPaymentStatus === 'not_paid' || (updates as any).waybillPaymentStatus === null) {
        setPayload.waybillPaidAt = null;
      }

      if (updates.storekeepingPaymentStatus === 'paid' && current.storekeepingPaymentStatus !== 'paid' && !updates.storekeepingPaidAt) {
        setPayload.storekeepingPaidAt = current.storekeepingPaidAt || now;
      } else if (updates.storekeepingPaymentStatus === 'not_paid' || (updates as any).storekeepingPaymentStatus === null) {
        setPayload.storekeepingPaidAt = null;
      }

      const [saved] = await db
        .update(consignments)
        .set(setPayload)
        .where(and(eq(consignments.id, id), eq(consignments.companyId, companyId)))
        .returning();

      const updated = mapConsignment(saved);
      if (changes.length > 0) {
        await this.createAuditLog({
          companyId,
          userId,
          userName,
          action: 'CONSIGNMENT_UPDATED',
          entityType: 'CONSIGNMENT',
          entityId: id,
          previousValue: JSON.stringify(current),
          newValue: JSON.stringify(updated),
          details: changes.join('; '),
        });
      }

      return { success: true, consignment: updated };
    } catch (err) {
      wrapDbError('updateConsignment', err);
    }
  },

  async deleteConsignment(
    id: string,
    companyId: string,
    userId?: string,
    userName?: string
  ): Promise<{ success: boolean; error?: string }> {
    try {
      await ensureLegacyDataMigrated();
      return await db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(consignments)
          .where(and(eq(consignments.id, id), eq(consignments.companyId, companyId)))
          .limit(1);

        if (!rows[0]) {
          return { success: false, error: 'Consignment record not found' };
        }
        const target = rows[0];
        const now = new Date().toISOString();

        await tx
          .insert(deletedWaybillCodes)
          .values({ code: target.code.toUpperCase(), deletedAt: now })
          .onConflictDoNothing();

        await tx.delete(consignments).where(and(eq(consignments.id, id), eq(consignments.companyId, companyId)));
        await tx.delete(collections).where(and(eq(collections.consignmentId, id), eq(collections.companyId, companyId)));
        await tx.delete(damageReports).where(and(eq(damageReports.consignmentId, id), eq(damageReports.companyId, companyId)));

        await tx.insert(auditLogs).values({
          id: `aud_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
          companyId,
          userId: userId || 'system',
          userName: userName || 'Authorized Staff',
          action: 'CONSIGNMENT_DELETED',
          entityType: 'CONSIGNMENT',
          entityId: id,
          previousValue: `Code: ${target.code}, Sender: ${target.senderName}, Driver: ${target.driverName}, Vehicle: ${target.vehicleNumber}`,
          details: `Consignment ${target.code} (${target.parcelCount} parcels) was permanently deleted by ${userName || 'User'}`,
          timestamp: now,
        });

        return { success: true };
      });
    } catch (err) {
      wrapDbError('deleteConsignment', err);
    }
  },

  // Collections
  async recordCollection(params: {
    companyId: string;
    consignmentId: string;
    quantity: number;
    collectorName?: string;
    collectorPhone?: string;
    collectorIdType?: string;
    notes?: string;
    waybillAmountPaid?: number;
    storekeepingAmountPaid?: number;
    markWaybillPaid?: boolean;
    markStorekeepingPaid?: boolean;
    collectedByUserId: string;
    collectedByName: string;
    branchId: string;
  }): Promise<{ success: boolean; collection?: CollectionRecord; consignment?: Consignment; error?: string }> {
    try {
      await ensureLegacyDataMigrated();
      const txResult = await db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(consignments)
          .where(and(eq(consignments.id, params.consignmentId), eq(consignments.companyId, params.companyId)))
          .limit(1);

        if (!rows[0]) {
          return { success: false, error: 'Consignment record not found' };
        }
        const consignment = rows[0];
        const qty = Math.floor(Number(params.quantity));
        if (qty <= 0) {
          return { success: false, error: 'Collection quantity must be at least 1' };
        }
        if (qty > consignment.remainingCount) {
          return {
            success: false,
            error: `Cannot collect ${qty} parcels. Only ${consignment.remainingCount} parcel(s) remaining in store.`,
          };
        }

        const newCollected = consignment.collectedCount + qty;
        const newRemaining = consignment.parcelCount - newCollected;
        const newStatus: ParcelStatus = newRemaining === 0 ? 'collected' : 'partially_collected';
        const now = new Date().toISOString();

        const rawWbPaid =
          params.waybillAmountPaid !== undefined && !isNaN(Number(params.waybillAmountPaid)) && Number(params.waybillAmountPaid) > 0
            ? Number(params.waybillAmountPaid)
            : undefined;
        const rawSkPaid =
          params.storekeepingAmountPaid !== undefined && !isNaN(Number(params.storekeepingAmountPaid)) && Number(params.storekeepingAmountPaid) > 0
            ? Number(params.storekeepingAmountPaid)
            : undefined;

        const effectiveWbPaid =
          rawWbPaid !== undefined
            ? rawWbPaid
            : params.markWaybillPaid && consignment.waybillPaymentStatus !== 'paid' && Number(consignment.waybillPrice || 0) > 0
            ? Number(consignment.waybillPrice)
            : undefined;
        const effectiveSkPaid =
          rawSkPaid !== undefined
            ? rawSkPaid
            : params.markStorekeepingPaid && consignment.storekeepingPaymentStatus !== 'paid' && Number(consignment.storekeepingPrice || 0) > 0
            ? Number(consignment.storekeepingPrice)
            : undefined;

        const paymentRecordedAt =
          effectiveWbPaid || effectiveSkPaid || params.markWaybillPaid || params.markStorekeepingPaid ? now : null;

        const [savedCollection] = await tx
          .insert(collections)
          .values({
            id: `col_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
            companyId: params.companyId,
            consignmentId: consignment.id,
            consignmentCode: consignment.code,
            quantityCollected: qty,
            remainingAfter: newRemaining,
            collectorName: params.collectorName?.trim() || 'Store Pickup',
            collectorPhone: params.collectorPhone?.trim() || '',
            collectorIdType: params.collectorIdType || '',
            notes: params.notes || '',
            waybillAmountPaid: effectiveWbPaid ?? null,
            storekeepingAmountPaid: effectiveSkPaid ?? null,
            paymentRecordedAt,
            collectedByUserId: params.collectedByUserId,
            collectedByName: params.collectedByName,
            branchId: params.branchId,
            timestamp: now,
          })
          .returning();

        const consignmentPatch: any = {
          collectedCount: newCollected,
          remainingCount: newRemaining,
          status: newStatus,
          updatedAt: now,
        };
        if (params.markWaybillPaid || (effectiveWbPaid && effectiveWbPaid > 0)) {
          consignmentPatch.waybillPaymentStatus = 'paid';
          consignmentPatch.waybillPrice = effectiveWbPaid ?? consignment.waybillPrice ?? null;
          consignmentPatch.waybillPaidAt = consignment.waybillPaidAt || now;
        }
        if (params.markStorekeepingPaid || (effectiveSkPaid && effectiveSkPaid > 0)) {
          consignmentPatch.storekeepingPaymentStatus = 'paid';
          consignmentPatch.storekeepingPrice = effectiveSkPaid ?? consignment.storekeepingPrice ?? null;
          consignmentPatch.storekeepingPaidAt = consignment.storekeepingPaidAt || now;
        }

        const [updatedConsignment] = await tx
          .update(consignments)
          .set(consignmentPatch)
          .where(eq(consignments.id, consignment.id))
          .returning();

        await tx.insert(auditLogs).values({
          id: `aud_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
          companyId: params.companyId,
          userId: params.collectedByUserId,
          userName: params.collectedByName,
          action: 'COLLECTION_RECORDED',
          entityType: 'CONSIGNMENT',
          entityId: consignment.id,
          previousValue: `Collected: ${consignment.collectedCount}, Remaining: ${consignment.remainingCount}`,
          newValue: `Collected: ${newCollected}, Remaining: ${newRemaining}${
            effectiveWbPaid || effectiveSkPaid
              ? `, Paid at pickup: WB ₦${effectiveWbPaid || 0}, SK ₦${effectiveSkPaid || 0}`
              : ''
          }`,
          details: `${qty} parcel(s) collected for consignment ${consignment.code}`,
          timestamp: now,
        });

        return {
          success: true,
          collection: mapCollection(savedCollection),
          consignment: mapConsignment(updatedConsignment),
        };
      });

      return txResult;
    } catch (err) {
      wrapDbError('recordCollection', err);
    }
  },

  async getCollections(companyId: string, consignmentId?: string): Promise<CollectionRecord[]> {
    try {
      await ensureLegacyDataMigrated();
      const condition = consignmentId
        ? and(eq(collections.companyId, companyId), eq(collections.consignmentId, consignmentId))
        : eq(collections.companyId, companyId);
      const rows = await db.select().from(collections).where(condition).orderBy(desc(collections.timestamp));
      return rows.map(mapCollection);
    } catch (err) {
      wrapDbError('getCollections', err);
    }
  },

  // Damage Reports
  async recordDamage(params: {
    companyId: string;
    consignmentId: string;
    description: string;
    severity: 'minor' | 'moderate' | 'severe';
    photos?: string[];
    reportedByUserId: string;
    reportedByName: string;
    branchId: string;
  }): Promise<{ success: boolean; report?: DamageReport; consignment?: Consignment; error?: string }> {
    try {
      await ensureLegacyDataMigrated();
      return await db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(consignments)
          .where(and(eq(consignments.id, params.consignmentId), eq(consignments.companyId, params.companyId)))
          .limit(1);

        if (!rows[0]) {
          return { success: false, error: 'Consignment not found' };
        }
        const consignment = rows[0];
        const now = new Date().toISOString();

        const [savedReport] = await tx
          .insert(damageReports)
          .values({
            id: `dmg_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
            companyId: params.companyId,
            consignmentId: consignment.id,
            consignmentCode: consignment.code,
            description: params.description.trim(),
            severity: params.severity,
            photos: params.photos || [],
            reportedByUserId: params.reportedByUserId,
            reportedByName: params.reportedByName,
            branchId: params.branchId,
            timestamp: now,
          })
          .returning();

        const [updatedConsignment] = await tx
          .update(consignments)
          .set({
            isDamaged: true,
            damageNotes: `${consignment.damageNotes ? consignment.damageNotes + ' | ' : ''}${params.description}`,
            damagePhotos: [...(Array.isArray(consignment.damagePhotos) ? consignment.damagePhotos : []), ...(params.photos || [])],
            status: consignment.remainingCount > 0 ? 'damaged' : consignment.status,
            updatedAt: now,
          })
          .where(eq(consignments.id, consignment.id))
          .returning();

        await tx.insert(auditLogs).values({
          id: `aud_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
          companyId: params.companyId,
          userId: params.reportedByUserId,
          userName: params.reportedByName,
          action: 'DAMAGE_REPORTED',
          entityType: 'CONSIGNMENT',
          entityId: consignment.id,
          details: `Severity: ${params.severity}. Description: ${params.description}`,
          timestamp: now,
        });

        return {
          success: true,
          report: mapDamageReport(savedReport),
          consignment: mapConsignment(updatedConsignment),
        };
      });
    } catch (err) {
      wrapDbError('recordDamage', err);
    }
  },

  async getDamageReports(companyId: string, consignmentId?: string): Promise<DamageReport[]> {
    try {
      await ensureLegacyDataMigrated();
      const condition = consignmentId
        ? and(eq(damageReports.companyId, companyId), eq(damageReports.consignmentId, consignmentId))
        : eq(damageReports.companyId, companyId);
      const rows = await db.select().from(damageReports).where(condition).orderBy(desc(damageReports.timestamp));
      return rows.map(mapDamageReport);
    } catch (err) {
      wrapDbError('getDamageReports', err);
    }
  },

  // Driver & Receiver History
  async getDriverHistory(companyId: string, driverIdentifier: string) {
    try {
      await ensureLegacyDataMigrated();
      const term = driverIdentifier.trim();
      const pattern = `%${term}%`;
      const rows = await db
        .select()
        .from(consignments)
        .where(
          and(
            eq(consignments.companyId, companyId),
            or(
              ilike(consignments.driverName, pattern),
              ilike(consignments.driverPhone, pattern),
              eq(consignments.driverId, term)
            )
          )
        )
        .orderBy(desc(consignments.createdAt));

      const matched = rows.map(mapConsignment);
      const totalConsignments = matched.length;
      const totalParcelsBrought = matched.reduce((sum, c) => sum + c.parcelCount, 0);
      const damagedConsignments = matched.filter((c) => c.isDamaged);
      const associatedVehicles = Array.from(new Set(matched.map((c) => c.vehicleNumber).filter(Boolean))) as string[];

      return {
        driverIdentifier,
        totalConsignments,
        totalParcelsBrought,
        damagedCount: damagedConsignments.length,
        associatedVehicles,
        consignments: matched.slice(0, 30),
      };
    } catch (err) {
      wrapDbError('getDriverHistory', err);
    }
  },

  async getReceiverHistory(companyId: string, receiverIdentifier: string) {
    try {
      await ensureLegacyDataMigrated();
      const pattern = `%${receiverIdentifier.trim()}%`;
      const rows = await db
        .select()
        .from(consignments)
        .where(
          and(
            eq(consignments.companyId, companyId),
            or(ilike(consignments.receiverName, pattern), ilike(consignments.receiverPhone, pattern))
          )
        )
        .orderBy(desc(consignments.createdAt));

      const matched = rows.map(mapConsignment);
      return {
        receiverIdentifier,
        totalConsignments: matched.length,
        totalParcels: matched.reduce((sum, c) => sum + c.parcelCount, 0),
        totalCollected: matched.reduce((sum, c) => sum + c.collectedCount, 0),
        totalRemaining: matched.reduce((sum, c) => sum + c.remainingCount, 0),
        consignments: matched.slice(0, 30),
      };
    } catch (err) {
      wrapDbError('getReceiverHistory', err);
    }
  },

  // Operational statistics
  async getOperationalStatistics(companyId: string, branchId?: string) {
    try {
      await ensureLegacyDataMigrated();
      const allCompanyConsignments = await this.getConsignments(companyId);
      const companyBranches = await this.getBranches(companyId);

      const list =
        branchId && branchId !== 'all'
          ? allCompanyConsignments.filter((c) => c.branchId === branchId)
          : allCompanyConsignments;

      const now = new Date();
      const todayStr = now.toISOString().split('T')[0];
      const currentMonthStr = todayStr.slice(0, 7);
      const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();

      const portalRegistrations = list.filter((c) => c.isCustomerInitiated || c.registeredByUserId === 'customer_portal');
      const portalRegisteredToday = portalRegistrations.filter((c) => (c.createdAt || c.receivedAt).startsWith(todayStr));
      const portalRegisteredThisWeek = portalRegistrations.filter((c) => (c.createdAt || c.receivedAt) >= sevenDaysAgo);
      const portalRegisteredThisMonth = portalRegistrations.filter((c) => (c.createdAt || c.receivedAt).startsWith(currentMonthStr));
      const portalParcelsToday = portalRegisteredToday.reduce((sum, c) => sum + c.parcelCount, 0);
      const portalParcelsThisMonth = portalRegisteredThisMonth.reduce((sum, c) => sum + c.parcelCount, 0);

      const totalParcelsRegisteredThisMonth = list
        .filter((c) => (c.createdAt || c.receivedAt).startsWith(currentMonthStr))
        .reduce((sum, c) => sum + c.parcelCount, 0);

      const physicallyAccepted = list.filter((c) => c.status !== 'customer_registered');
      const todayAccepted = physicallyAccepted.filter((c) => (c.arrivalConfirmedAt || c.receivedAt || c.createdAt).startsWith(todayStr));
      const parcelsReceivedToday = todayAccepted.reduce((sum, c) => sum + c.parcelCount, 0);
      const totalParcelsPhysicallyReceived = physicallyAccepted.reduce((sum, c) => sum + c.parcelCount, 0);

      const inStorageList = list.filter(
        (c) => (c.status === 'in_storage' || c.status === 'received' || c.status === 'partially_collected') && c.remainingCount > 0
      );
      const totalInStorage = inStorageList.reduce((sum, c) => sum + c.remainingCount, 0);

      const dispatchedList = list.filter((c) => c.status === 'dispatched' && c.remainingCount > 0);
      const dispatchedCount = dispatchedList.length;
      const dispatchedParcelsOnRoad = dispatchedList.reduce((sum, c) => sum + c.remainingCount, 0);

      const pendingCustomerRegistrations = list.filter((c) => c.status === 'customer_registered').length;
      const pendingCustomerParcels = list
        .filter((c) => c.status === 'customer_registered')
        .reduce((sum, c) => sum + c.parcelCount, 0);

      const totalCollected = list.reduce((sum, c) => sum + c.collectedCount, 0);
      const partiallyCollectedCount = list.filter(
        (c) => c.status === 'partially_collected' || (c.collectedCount > 0 && c.remainingCount > 0)
      ).length;
      const fullyCollectedCount = list.filter(
        (c) => c.status === 'collected' || (c.collectedCount > 0 && c.remainingCount === 0)
      ).length;

      const damagedParcelsCount = list.filter((c) => c.isDamaged).length;
      const incompleteRecordsCount = list.filter(
        (c) =>
          c.status === 'customer_registered' ||
          !c.storageLocation ||
          (c.vehicleNumber ? c.vehicleNumber.includes('Pending') : false)
      ).length;

      const branchStats = companyBranches.map((b) => {
        const bConsignments = allCompanyConsignments.filter(
          (c) => c.branchId === b.id || c.originBranchId === b.id
        );
        const bRemaining = bConsignments
          .filter((c) => c.status !== 'customer_registered' && c.status !== 'dispatched')
          .reduce((sum, c) => sum + c.remainingCount, 0);
        const bCollected = bConsignments.reduce((sum, c) => sum + c.collectedCount, 0);
        const bDamaged = bConsignments.filter((c) => c.isDamaged).length;
        return {
          branchId: b.id,
          branchName: b.name,
          code: b.code,
          totalConsignments: bConsignments.length,
          parcelsInStorage: bRemaining,
          parcelsCollected: bCollected,
          damagedCount: bDamaged,
        };
      });

      return {
        todayDate: todayStr,
        currentMonth: currentMonthStr,
        consignmentsReceivedToday: todayAccepted.length,
        parcelsReceivedToday,
        totalParcelsPhysicallyReceived,
        portalRegisteredTodayCount: portalRegisteredToday.length,
        portalParcelsToday,
        portalRegisteredThisWeekCount: portalRegisteredThisWeek.length,
        portalRegisteredThisMonthCount: portalRegisteredThisMonth.length,
        portalParcelsThisMonth,
        totalParcelsRegisteredThisMonth,
        pendingCustomerRegistrations,
        pendingCustomerParcels,
        totalParcelsInStorage: totalInStorage,
        consignmentsInStorageCount: inStorageList.length,
        dispatchedInTransitCount: dispatchedCount,
        goodsOnTheRoadCount: dispatchedCount,
        parcelsOnTheRoad: dispatchedParcelsOnRoad,
        totalParcelsCollected: totalCollected,
        partiallyCollectedCount,
        fullyCollectedCount,
        damagedParcelsCount,
        incompleteRecordsCount,
        totalConsignmentsCount: list.length,
        totalParcelsAllTime: physicallyAccepted.reduce((sum, c) => sum + c.parcelCount, 0),
        totalParcelsRemaining: totalInStorage,
        branchStats,
      };
    } catch (err) {
      wrapDbError('getOperationalStatistics', err);
    }
  },

  // Audit Logs
  async createAuditLog(log: Omit<AuditLog, 'id' | 'timestamp'>): Promise<AuditLog> {
    try {
      await ensureLegacyDataMigrated();
      const [saved] = await db
        .insert(auditLogs)
        .values({
          id: `aud_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
          companyId: log.companyId,
          userId: log.userId,
          userName: log.userName,
          action: log.action,
          entityType: log.entityType,
          entityId: log.entityId,
          previousValue: log.previousValue ?? null,
          newValue: log.newValue ?? null,
          details: log.details ?? null,
          timestamp: new Date().toISOString(),
        })
        .returning();
      return mapAuditLog(saved);
    } catch (err) {
      wrapDbError('createAuditLog', err);
    }
  },

  async getAuditLogs(companyId: string, limit: number = 100): Promise<AuditLog[]> {
    try {
      await ensureLegacyDataMigrated();
      const rows = await db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.companyId, companyId))
        .orderBy(desc(auditLogs.timestamp))
        .limit(limit);
      return rows.map(mapAuditLog);
    } catch (err) {
      wrapDbError('getAuditLogs', err);
    }
  },

  // WORLD SEARCH
  async worldSearchWaybill(
    code: string,
    queryingCompanyId: string,
    userId: string,
    userName: string
  ): Promise<{
    found: boolean;
    consignment?: Consignment;
    companyName?: string;
    companyCode?: string;
    message?: string;
  }> {
    try {
      await ensureLegacyDataMigrated();
      const cleanCode = (code || '').trim().toUpperCase();
      if (!cleanCode) {
        return { found: false, message: 'NO MATCHING WAYBILL FOUND' };
      }

      const [matchRow] = await db
        .select()
        .from(consignments)
        .where(eq(sql`UPPER(${consignments.code})`, cleanCode))
        .limit(1);

      if (!matchRow) {
        return { found: false, message: 'NO MATCHING WAYBILL FOUND' };
      }

      const originatingCompany = await this.getCompany(matchRow.companyId);

      await this.createAuditLog({
        companyId: queryingCompanyId,
        userId,
        userName,
        action: 'WORLD_SEARCH_PERFORMED',
        entityType: 'CONSIGNMENT',
        entityId: matchRow.id,
        newValue: `Looked up Waybill Code: ${cleanCode}`,
        details: `Originating Carrier: ${originatingCompany?.name || 'Registered Transport Company'} (${originatingCompany?.code || 'N/A'}). Status: ${matchRow.status}`,
      });

      return {
        found: true,
        consignment: mapConsignment(matchRow),
        companyName: originatingCompany?.name || 'Registered Transport Company',
        companyCode: originatingCompany?.code || '',
      };
    } catch (err) {
      wrapDbError('worldSearchWaybill', err);
    }
  },

  // Customer-Initiated Waybills
  async createCustomerWaybill(data: {
    companyCode: string;
    senderName?: string;
    senderPhone?: string;
    receiverName?: string;
    receiverPhone?: string;
    description: string;
    parcelCount: number;
    fromCity: string;
    toCity: string;
    photos?: string[];
  }): Promise<{ success: boolean; consignment?: Consignment; company?: Company; error?: string }> {
    try {
      await ensureLegacyDataMigrated();
      const company = await this.getCompanyByCode(data.companyCode);
      if (!company) {
        return { success: false, error: `Transport company with code '${data.companyCode}' not found.` };
      }

      const companyBranches = await this.getBranches(company.id);
      const fromCityClean = (data.fromCity || 'Origin Station').trim();
      const toCityClean = (data.toCity || 'Destination Station').trim();

      const originBranch =
        companyBranches.find(
          (b) =>
            b.name.toLowerCase().includes(fromCityClean.toLowerCase()) ||
            b.state.toLowerCase().includes(fromCityClean.toLowerCase())
        ) || companyBranches[0];

      const destBranch =
        companyBranches.find(
          (b) =>
            b.name.toLowerCase().includes(toCityClean.toLowerCase()) ||
            b.state.toLowerCase().includes(toCityClean.toLowerCase())
        ) || originBranch;

      const parcelCount = Math.max(1, Number(data.parcelCount) || 1);
      const code = await this.generateUniqueCode(company.id, parcelCount);
      const now = new Date().toISOString();
      const id = `cng_cust_${Date.now()}_${Math.floor(Math.random() * 1000)}`;

      const [saved] = await db
        .insert(consignments)
        .values({
          id,
          companyId: company.id,
          companyCode: company.code || null,
          code,
          fromCity: fromCityClean,
          toCity: toCityClean,
          senderName: data.senderName?.trim() || 'Walk-in Sender',
          senderPhone: data.senderPhone?.trim() || '',
          receiverName: data.receiverName?.trim() || 'To be collected',
          receiverPhone: data.receiverPhone?.trim() || '',
          driverName: 'Pending Depot Verification',
          driverPhone: '',
          vehicleNumber: 'Pending Bus Assignment',
          branchId: originBranch?.id || '',
          originBranchId: originBranch?.id ?? null,
          destinationBranchId: destBranch?.id ?? null,
          registeredByUserId: 'customer_portal',
          registeredByName: 'Customer Online Registration',
          isCustomerInitiated: true,
          parcelCount,
          collectedCount: 0,
          remainingCount: parcelCount,
          status: 'customer_registered',
          storageLocation: 'Pre-registered (Awaiting Depot Intake)',
          description: data.description.trim(),
          photos: data.photos || [],
          isDamaged: false,
          damagePhotos: [],
          receivedAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      await this.createAuditLog({
        companyId: company.id,
        userId: 'customer_portal',
        userName: data.senderName?.trim() || 'Online Customer',
        action: 'CUSTOMER_WAYBILL_INITIATED',
        entityType: 'CONSIGNMENT',
        entityId: saved.id,
        newValue: `Waybill Code: ${code}, Route: ${fromCityClean} -> ${toCityClean}, Parcels: ${parcelCount}`,
        details: 'Customer initiated waybill online before depot visit',
      });

      return { success: true, consignment: mapConsignment(saved), company };
    } catch (err) {
      wrapDbError('createCustomerWaybill', err);
    }
  },

  async verifyAndDispatch(
    consignmentId: string,
    companyId: string,
    payload: {
      driverName?: string;
      driverPhone?: string;
      vehicleNumber?: string;
      originBranchId: string;
      destinationBranchId: string;
      description?: string;
      parcelCount?: number;
      senderName?: string;
      senderPhone?: string;
      receiverName?: string;
      receiverPhone?: string;
    },
    userId: string,
    userName: string
  ): Promise<{ success: boolean; consignment?: Consignment; error?: string }> {
    try {
      await ensureLegacyDataMigrated();
      const current = await this.getConsignmentById(consignmentId, companyId);
      if (!current) {
        return { success: false, error: 'Consignment not found' };
      }

      const cleanVehicle = payload.vehicleNumber ? payload.vehicleNumber.trim().toUpperCase() : '';
      const cleanDriverName = payload.driverName ? payload.driverName.trim() : '';
      const cleanDriverPhone = payload.driverPhone ? payload.driverPhone.trim() : '';

      if (cleanVehicle) {
        const vCheck = isValidVehicleNumber(cleanVehicle);
        if (!vCheck.valid) {
          return { success: false, error: vCheck.error || 'Invalid vehicle number' };
        }
      }

      let driverId = current.driverId ?? null;
      if (cleanDriverName) {
        const driver = await this.findOrCreateDriver(companyId, cleanDriverName, cleanDriverPhone, cleanVehicle || undefined);
        driverId = driver.id;
      }

      let vehicleId = current.vehicleId ?? null;
      if (cleanVehicle) {
        const vehicle = await this.findOrCreateVehicle(companyId, cleanVehicle, driverId ?? undefined);
        vehicleId = vehicle.id;
      }

      const parcelCount = payload.parcelCount ? Math.max(1, Number(payload.parcelCount)) : current.parcelCount;
      const now = new Date().toISOString();

      const [saved] = await db
        .update(consignments)
        .set({
          driverId,
          driverName: cleanDriverName || null,
          driverPhone: cleanDriverPhone || null,
          vehicleId,
          vehicleNumber: cleanVehicle || null,
          branchId: payload.originBranchId,
          originBranchId: payload.originBranchId,
          destinationBranchId: payload.destinationBranchId,
          description: payload.description ? payload.description.trim() : current.description,
          senderName: payload.senderName !== undefined ? payload.senderName.trim() : current.senderName,
          senderPhone: payload.senderPhone !== undefined ? payload.senderPhone.trim() : current.senderPhone,
          receiverName: payload.receiverName !== undefined ? payload.receiverName.trim() : current.receiverName,
          receiverPhone: payload.receiverPhone !== undefined ? payload.receiverPhone.trim() : current.receiverPhone,
          parcelCount,
          remainingCount: parcelCount - current.collectedCount,
          status: 'dispatched',
          dispatchedAt: now,
          verifiedByUserId: userId,
          verifiedByName: userName,
          storageLocation: cleanVehicle ? `Dispatched (${cleanVehicle})` : 'Dispatched',
          updatedAt: now,
        })
        .where(and(eq(consignments.id, consignmentId), eq(consignments.companyId, companyId)))
        .returning();

      const updated = mapConsignment(saved);
      await this.createAuditLog({
        companyId,
        userId,
        userName,
        action: 'WAYBILL_VERIFIED_AND_DISPATCHED',
        entityType: 'CONSIGNMENT',
        entityId: updated.id,
        newValue: `Waybill ${updated.code} verified & dispatched${updated.vehicleNumber ? ` on ${updated.vehicleNumber}` : ''}${updated.driverName ? ` (Driver: ${updated.driverName})` : ''}`,
        details: `Dispatched from branch ${payload.originBranchId} to branch ${payload.destinationBranchId}`,
      });

      return { success: true, consignment: updated };
    } catch (err) {
      wrapDbError('verifyAndDispatch', err);
    }
  },

  async confirmArrivalAndStore(
    consignmentId: string,
    companyId: string,
    payload: {
      storageLocation: string;
      destinationBranchId: string;
      isDamaged?: boolean;
      damageNotes?: string;
    },
    userId: string,
    userName: string
  ): Promise<{ success: boolean; consignment?: Consignment; error?: string }> {
    try {
      await ensureLegacyDataMigrated();
      const current = await this.getConsignmentById(consignmentId, companyId);
      if (!current) {
        return { success: false, error: 'Consignment not found' };
      }

      const now = new Date().toISOString();
      const [saved] = await db
        .update(consignments)
        .set({
          branchId: payload.destinationBranchId,
          destinationBranchId: payload.destinationBranchId,
          storageLocation: payload.storageLocation.trim() || 'General Storehouse Shelf',
          status: payload.isDamaged ? 'damaged' : 'in_storage',
          isDamaged: payload.isDamaged ? true : current.isDamaged,
          damageNotes: payload.damageNotes ? payload.damageNotes.trim() : current.damageNotes,
          arrivalConfirmedAt: now,
          receivedAt: now,
          receivedByUserId: userId,
          receivedByName: userName,
          updatedAt: now,
        })
        .where(and(eq(consignments.id, consignmentId), eq(consignments.companyId, companyId)))
        .returning();

      const updated = mapConsignment(saved);
      await this.createAuditLog({
        companyId,
        userId,
        userName,
        action: 'ARRIVAL_CONFIRMED_PLACED_IN_STORAGE',
        entityType: 'CONSIGNMENT',
        entityId: updated.id,
        newValue: `Waybill ${updated.code} physically received & stored at ${updated.storageLocation}`,
        details: `Confirmed arrival at destination branch ${payload.destinationBranchId} by ${userName}`,
      });

      await smsGateAppEngine.handleParcelArrival({
        companyId,
        consignment: updated,
        overrideBranchId: payload.destinationBranchId,
      });

      return { success: true, consignment: updated };
    } catch (err) {
      wrapDbError('confirmArrivalAndStore', err);
    }
  },

  async acceptAndStoreConsignment(
    consignmentId: string,
    companyId: string,
    payload: {
      action: 'store' | 'dispatch' | 'update_only';
      actualParcelCount?: number;
      description?: string;
      senderName?: string;
      senderPhone?: string;
      receiverName?: string;
      receiverPhone?: string;
      driverName?: string;
      driverPhone?: string;
      vehicleNumber?: string;
      storageLocation?: string;
      branchId?: string;
      originBranchId?: string;
      destinationBranchId?: string;
      isDamaged?: boolean;
      damageNotes?: string;
    },
    userId: string,
    userName: string
  ): Promise<{ success: boolean; consignment?: Consignment; error?: string }> {
    try {
      await ensureLegacyDataMigrated();
      const current = await this.getConsignmentById(consignmentId, companyId);
      if (!current) {
        return { success: false, error: 'Consignment not found' };
      }

      const now = new Date().toISOString();
      const actualCount =
        payload.actualParcelCount !== undefined ? Math.max(1, Number(payload.actualParcelCount)) : current.parcelCount;
      const remaining = Math.max(0, actualCount - current.collectedCount);

      let driverId = current.driverId;
      let vehicleId = current.vehicleId;
      let finalVehicleNum = current.vehicleNumber || '';
      let finalDriverName = current.driverName || '';
      let finalDriverPhone = current.driverPhone || '';

      if (payload.driverName !== undefined) {
        finalDriverName = payload.driverName.trim();
        finalDriverPhone = payload.driverPhone !== undefined ? payload.driverPhone.trim() : finalDriverPhone;
        if (finalDriverName) {
          const driver = await this.findOrCreateDriver(
            companyId,
            finalDriverName,
            finalDriverPhone,
            payload.vehicleNumber
          );
          driverId = driver.id;
        } else {
          driverId = undefined;
        }
      }

      if (payload.vehicleNumber !== undefined) {
        finalVehicleNum = payload.vehicleNumber.trim().toUpperCase();
        if (finalVehicleNum) {
          const vCheck = isValidVehicleNumber(finalVehicleNum);
          if (!vCheck.valid) {
            return { success: false, error: vCheck.error || 'Invalid vehicle number' };
          }
          const vehicle = await this.findOrCreateVehicle(companyId, finalVehicleNum, driverId);
          vehicleId = vehicle.id;
        } else {
          vehicleId = undefined;
        }
      }

      let newStatus = current.status;
      let storageLocation = current.storageLocation;
      let dispatchedAt = current.dispatchedAt;
      let receivedAt = current.receivedAt;

      if (payload.action === 'store') {
        newStatus = payload.isDamaged ? 'damaged' : 'in_storage';
        storageLocation = payload.storageLocation?.trim() || 'Storehouse Shelf';
        receivedAt = now;
      } else if (payload.action === 'dispatch') {
        newStatus = 'dispatched';
        dispatchedAt = now;
        storageLocation = finalVehicleNum ? `Dispatched (${finalVehicleNum})` : 'Dispatched';
      }

      const [saved] = await db
        .update(consignments)
        .set({
          parcelCount: actualCount,
          remainingCount: remaining,
          senderName: payload.senderName !== undefined ? payload.senderName.trim() : current.senderName,
          senderPhone: payload.senderPhone !== undefined ? payload.senderPhone.trim() : current.senderPhone,
          receiverName: payload.receiverName !== undefined ? payload.receiverName.trim() : current.receiverName,
          receiverPhone: payload.receiverPhone !== undefined ? payload.receiverPhone.trim() : current.receiverPhone,
          description: payload.description !== undefined ? payload.description.trim() : current.description,
          driverId: driverId ?? null,
          driverName: finalDriverName || null,
          driverPhone: finalDriverPhone || null,
          vehicleId: vehicleId ?? null,
          vehicleNumber: finalVehicleNum || null,
          branchId: payload.branchId || payload.originBranchId || current.branchId,
          originBranchId: payload.originBranchId || current.originBranchId || null,
          destinationBranchId: payload.destinationBranchId || current.destinationBranchId || null,
          status: newStatus,
          storageLocation,
          dispatchedAt: dispatchedAt ?? null,
          receivedAt,
          isDamaged: payload.isDamaged !== undefined ? !!payload.isDamaged : current.isDamaged,
          damageNotes: payload.damageNotes !== undefined ? payload.damageNotes.trim() : current.damageNotes ?? null,
          verifiedByUserId: userId,
          verifiedByName: userName,
          updatedAt: now,
        })
        .where(and(eq(consignments.id, consignmentId), eq(consignments.companyId, companyId)))
        .returning();

      const updated = mapConsignment(saved);
      await this.createAuditLog({
        companyId,
        userId,
        userName,
        action:
          payload.action === 'dispatch'
            ? 'WAYBILL_DISPATCHED'
            : payload.action === 'store'
            ? 'WAYBILL_PHYSICALLY_ACCEPTED'
            : 'WAYBILL_INFO_UPDATED',
        entityType: 'CONSIGNMENT',
        entityId: updated.id,
        newValue: `Waybill ${updated.code} processed by storekeeper: action=${payload.action}, status=${updated.status}`,
        details: `Quantity: ${updated.parcelCount}, Driver: ${updated.driverName}, Vehicle: ${updated.vehicleNumber}`,
      });

      return { success: true, consignment: updated };
    } catch (err) {
      wrapDbError('acceptAndStoreConsignment', err);
    }
  },

  async getIncomingConsignments(companyId: string, destinationBranchId?: string): Promise<Consignment[]> {
    try {
      await ensureLegacyDataMigrated();
      const conditions = [eq(consignments.companyId, companyId), eq(consignments.status, 'dispatched')];
      if (destinationBranchId && destinationBranchId !== 'all') {
        conditions.push(eq(consignments.destinationBranchId, destinationBranchId));
      }
      const rows = await db
        .select()
        .from(consignments)
        .where(and(...conditions))
        .orderBy(desc(consignments.dispatchedAt), desc(consignments.updatedAt));
      return rows.map(mapConsignment);
    } catch (err) {
      wrapDbError('getIncomingConsignments', err);
    }
  },

  // Missing Parcel Reports
  async getMissingReports(companyId: string, branchId?: string): Promise<MissingParcelReport[]> {
    try {
      await ensureLegacyDataMigrated();
      const condition = branchId
        ? and(eq(missingReports.companyId, companyId), eq(missingReports.branchId, branchId))
        : eq(missingReports.companyId, companyId);
      const rows = await db.select().from(missingReports).where(condition).orderBy(desc(missingReports.reportedAt));
      return rows.map(mapMissingReport);
    } catch (err) {
      wrapDbError('getMissingReports', err);
    }
  },

  async createMissingReport(data: Omit<MissingParcelReport, 'id' | 'reportedAt'>): Promise<MissingParcelReport> {
    try {
      await ensureLegacyDataMigrated();
      const [saved] = await db
        .insert(missingReports)
        .values({
          id: `msr_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
          companyId: data.companyId,
          branchId: data.branchId || '',
          consignmentCode: data.consignmentCode.trim().toUpperCase(),
          reportedByUserId: data.reportedByUserId,
          reportedByName: data.reportedByName,
          reportedAt: new Date().toISOString(),
          missingCount: Math.max(1, Number(data.missingCount) || 1),
          lastKnownLocation: data.lastKnownLocation || 'Unknown Shelf',
          investigationStatus: data.investigationStatus || 'investigating',
          notes: data.notes || '',
        })
        .returning();
      return mapMissingReport(saved);
    } catch (err) {
      wrapDbError('createMissingReport', err);
    }
  },

  async updateMissingReport(
    id: string,
    companyId: string,
    updates: Partial<MissingParcelReport>
  ): Promise<MissingParcelReport | undefined> {
    try {
      await ensureLegacyDataMigrated();
      const setPayload: any = {};
      if (updates.investigationStatus !== undefined) setPayload.investigationStatus = updates.investigationStatus;
      if (updates.notes !== undefined) setPayload.notes = updates.notes;
      if (updates.lastKnownLocation !== undefined) setPayload.lastKnownLocation = updates.lastKnownLocation;
      if (updates.missingCount !== undefined) setPayload.missingCount = Number(updates.missingCount);

      const [saved] = await db
        .update(missingReports)
        .set(setPayload)
        .where(and(eq(missingReports.id, id), eq(missingReports.companyId, companyId)))
        .returning();
      return saved ? mapMissingReport(saved) : undefined;
    } catch (err) {
      wrapDbError('updateMissingReport', err);
    }
  },

  // ==========================================
  // EMAIL VERIFICATION (OTP + SINGLE-USE TOKEN)
  // ==========================================

  async createEmailVerificationCode(params: {
    email: string;
    purpose: 'registration' | 'change_email' | 'employee_registration';
    checkDuplicateEmail?: boolean;
  }): Promise<{ id: string; code: string; expiresAt: string; expiresMinutes: number }> {
    try {
      await ensureLegacyDataMigrated();
      const cleanEmail = (params.email || '').trim().toLowerCase();
      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        throw new ValidationError('Please enter a valid email address.');
      }

      if (params.checkDuplicateEmail !== false) {
        const existingUser = await this.getUserByEmail(cleanEmail);
        if (existingUser) {
          throw new ConflictError('An account with this email address already exists.');
        }
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();

      // Check 60-second resend cooldown for active pending verification
      const recentRows = await db
        .select()
        .from(emailVerifications)
        .where(
          and(
            eq(sql`LOWER(${emailVerifications.email})`, cleanEmail),
            eq(emailVerifications.purpose, params.purpose),
            eq(emailVerifications.used, false)
          )
        )
        .orderBy(desc(emailVerifications.createdAt))
        .limit(1);

      if (recentRows[0]) {
        const lastSentMs = new Date(recentRows[0].lastSentAt).getTime();
        const elapsedSec = Math.floor((nowMs - lastSentMs) / 1000);
        if (elapsedSec < 60) {
          throw new ValidationError(
            `Please wait ${60 - elapsedSec} seconds before requesting another verification code.`,
            429
          );
        }
        // Invalidate prior unused codes
        await db
          .update(emailVerifications)
          .set({ used: true })
          .where(
            and(
              eq(sql`LOWER(${emailVerifications.email})`, cleanEmail),
              eq(emailVerifications.purpose, params.purpose),
              eq(emailVerifications.used, false)
            )
          );
      }

      const code = String(crypto.randomInt(100000, 1000000));
      const expiresMinutes = 15;
      const expiresAt = new Date(nowMs + expiresMinutes * 60 * 1000).toISOString();
      const id = `evf_${nowMs}_${crypto.randomBytes(4).toString('hex')}`;

      await db.insert(emailVerifications).values({
        id,
        email: cleanEmail,
        purpose: params.purpose,
        codeHash: sha256Hex(`${cleanEmail}:${params.purpose}:${code}`),
        attempts: 0,
        maxAttempts: 5,
        used: false,
        verifiedToken: null,
        verifiedTokenUsed: false,
        verifiedAt: null,
        expiresAt,
        lastSentAt: nowIso,
        createdAt: nowIso,
      });

      return { id, code, expiresAt, expiresMinutes };
    } catch (err) {
      wrapDbError('createEmailVerificationCode', err);
    }
  },

  async cancelFailedEmailVerification(id: string): Promise<void> {
    try {
      await db.delete(emailVerifications).where(eq(emailVerifications.id, id));
    } catch (err) {
      console.warn('Failed to delete unsent email verification record:', err);
    }
  },

  async verifyEmailCode(params: {
    email: string;
    purpose: 'registration' | 'change_email' | 'employee_registration';
    code: string;
  }): Promise<{ verifiedToken: string; email: string }> {
    try {
      await ensureLegacyDataMigrated();
      const cleanEmail = (params.email || '').trim().toLowerCase();
      const cleanCode = (params.code || '').trim();
      if (!cleanEmail || !cleanCode) {
        throw new ValidationError('Email and verification code are required.');
      }

      const rows = await db
        .select()
        .from(emailVerifications)
        .where(
          and(
            eq(sql`LOWER(${emailVerifications.email})`, cleanEmail),
            eq(emailVerifications.purpose, params.purpose),
            eq(emailVerifications.used, false)
          )
        )
        .orderBy(desc(emailVerifications.createdAt))
        .limit(1);

      const record = rows[0];
      if (!record) {
        throw new ValidationError('No active verification code found. Please request a new verification code.');
      }

      if (Date.now() > new Date(record.expiresAt).getTime()) {
        await db.update(emailVerifications).set({ used: true }).where(eq(emailVerifications.id, record.id));
        throw new ValidationError('Verification code has expired. Please request a new code.');
      }

      if (record.attempts >= record.maxAttempts) {
        await db.update(emailVerifications).set({ used: true }).where(eq(emailVerifications.id, record.id));
        throw new ValidationError('Maximum verification attempts exceeded. Please request a new code.');
      }

      const expectedHash = sha256Hex(`${cleanEmail}:${params.purpose}:${cleanCode}`);
      if (expectedHash !== record.codeHash) {
        const nextAttempts = record.attempts + 1;
        const lockNow = nextAttempts >= record.maxAttempts;
        await db
          .update(emailVerifications)
          .set({ attempts: nextAttempts, used: lockNow })
          .where(eq(emailVerifications.id, record.id));
        if (lockNow) {
          throw new ValidationError('Maximum verification attempts exceeded. Please request a new code.');
        }
        throw new ValidationError(
          `Invalid verification code. ${record.maxAttempts - nextAttempts} attempt(s) remaining.`
        );
      }

      const verifiedToken = crypto.randomBytes(24).toString('hex');
      const verifiedTokenHash = sha256Hex(verifiedToken);
      const updated = await db
        .update(emailVerifications)
        .set({
          used: true,
          verifiedToken: verifiedTokenHash,
          verifiedAt: new Date().toISOString(),
        })
        .where(and(eq(emailVerifications.id, record.id), eq(emailVerifications.used, false)))
        .returning({ id: emailVerifications.id });

      if (updated.length === 0) {
        throw new ValidationError('Verification code was already used. Please request a new code.');
      }

      return { verifiedToken, email: cleanEmail };
    } catch (err) {
      wrapDbError('verifyEmailCode', err);
    }
  },

  async consumeVerifiedEmailToken(params: {
    email: string;
    purpose: 'registration' | 'change_email' | 'employee_registration';
    token: string;
  }): Promise<boolean> {
    try {
      await ensureLegacyDataMigrated();
      const cleanEmail = (params.email || '').trim().toLowerCase();
      const tokenHash = sha256Hex(String(params.token || '').trim());
      const minVerifiedAt = new Date(Date.now() - 60 * 60 * 1000).toISOString();

      const updated = await db
        .update(emailVerifications)
        .set({ verifiedTokenUsed: true })
        .where(
          and(
            eq(sql`LOWER(${emailVerifications.email})`, cleanEmail),
            eq(emailVerifications.purpose, params.purpose),
            eq(emailVerifications.verifiedToken, tokenHash),
            eq(emailVerifications.used, true),
            eq(emailVerifications.verifiedTokenUsed, false),
            sql`${emailVerifications.verifiedAt} >= ${minVerifiedAt}`
          )
        )
        .returning({ id: emailVerifications.id });

      return updated.length > 0;
    } catch (err) {
      wrapDbError('consumeVerifiedEmailToken', err);
    }
  },

  // ==========================================
  // PLATFORM SETTINGS & SUBSCRIPTIONS
  // ==========================================

  async getPlatformSettings(): Promise<typeof platformSettings.$inferSelect> {
    try {
      await ensureLegacyDataMigrated();
      await ensurePlatformInitialized();
      const rows = await db.select().from(platformSettings).where(eq(platformSettings.id, 'default')).limit(1);
      return rows[0];
    } catch (err) {
      wrapDbError('getPlatformSettings', err);
    }
  },

  async getPaymentReceivingDetails(includeCommission = false): Promise<PaymentReceivingDetails> {
    const s = await this.getPlatformSettings();
    const res: PaymentReceivingDetails = {
      bankName: s.paymentBankName,
      accountName: s.paymentAccountName,
      accountNumber: s.paymentAccountNumber,
      proPriceNgn: s.proPriceNgn,
      annualPriceNgn: s.annualPriceNgn,
      businessPriceNgn: s.businessPriceNgn ?? 15000,
      businessAnnualPriceNgn: s.businessAnnualPriceNgn ?? 150000,
      trialDays: s.trialDays,
    };
    if (includeCommission) {
      res.commissionPercentage = Number(s.commissionPercentage);
    }
    return res;
  },

  async getCompanyAndSubscription(
    companyId: string
  ): Promise<{ company: Company; subscription: CompanySubscriptionInfo } | undefined> {
    try {
      await ensureLegacyDataMigrated();
      const [company, settings] = await Promise.all([this.getCompany(companyId), this.getPlatformSettings()]);
      if (!company) return undefined;
      return { company, subscription: computeSubscriptionInfo(company, settings) };
    } catch (err) {
      wrapDbError('getCompanyAndSubscription', err);
    }
  },

  async getCompanySubscriptionInfo(companyId: string): Promise<CompanySubscriptionInfo | undefined> {
    const res = await this.getCompanyAndSubscription(companyId);
    return res?.subscription;
  },

  async getCompanySubscriptionPayments(companyId: string): Promise<SubscriptionPayment[]> {
    try {
      await ensureLegacyDataMigrated();
      const rows = await db
        .select()
        .from(subscriptionPayments)
        .where(eq(subscriptionPayments.companyId, companyId))
        .orderBy(desc(subscriptionPayments.createdAt));
      return rows.map(mapSubscriptionPayment);
    } catch (err) {
      wrapDbError('getCompanySubscriptionPayments', err);
    }
  },

  async submitSubscriptionPayment(params: {
    companyId: string;
    userId: string;
    userName: string;
    planTier?: SubscriptionTier;
    billingCycle?: BillingCycle;
    transferReference?: string;
    evidenceImage: string;
    notes?: string;
  }): Promise<SubscriptionPayment> {
    try {
      await ensureLegacyDataMigrated();
      const [company, settings] = await Promise.all([
        this.getCompany(params.companyId),
        this.getPlatformSettings(),
      ]);
      if (!company) {
        throw new ValidationError('Company account not found.', 404);
      }
      if (!params.evidenceImage || !params.evidenceImage.trim()) {
        throw new ValidationError('Please upload a payment screenshot or receipt evidence.');
      }

      const planTier: SubscriptionTier = normalizeSubscriptionTier(params.planTier);
      const planDef = STOQWISE_PLAN_CONFIG[planTier];
      const billingCycle: BillingCycle = params.billingCycle === 'annual' ? 'annual' : 'monthly';
      const durationDays = billingCycle === 'annual' ? 365 : 30;
      const amountNgn =
        planTier === 'business'
          ? billingCycle === 'annual'
            ? (settings.businessAnnualPriceNgn ?? 150000)
            : (settings.businessPriceNgn ?? 15000)
          : billingCycle === 'annual'
          ? (company.lockedAnnualPriceNgn ?? settings.annualPriceNgn)
          : (company.lockedMonthlyPriceNgn ?? settings.proPriceNgn);
      const planName = `${planDef.label} (${billingCycle === 'annual' ? 'Annual' : 'Monthly'})`;

      const now = new Date().toISOString();
      const [saved] = await db
        .insert(subscriptionPayments)
        .values({
          id: `pay_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
          companyId: company.id,
          companyName: company.name,
          companyCode: company.code || '',
          planName,
          planTier,
          billingCycle,
          durationDays,
          recordedManually: false,
          amountNgn,
          submittedByUserId: params.userId,
          submittedByName: params.userName,
          bankNameUsed: settings.paymentBankName,
          accountNameUsed: settings.paymentAccountName,
          accountNumberUsed: settings.paymentAccountNumber,
          transferReference: params.transferReference?.trim() || null,
          evidenceImage: params.evidenceImage.trim(),
          notes: params.notes?.trim() || null,
          status: 'pending',
          referredByReferrerId: company.referredByReferrerId ?? null,
          referredByUsername: company.referredByUsername ?? null,
          referredByCode: company.referredByCode ?? null,
          createdAt: now,
        })
        .returning();

      await this.createAuditLog({
        companyId: company.id,
        userId: params.userId,
        userName: params.userName,
        action: 'SUBSCRIPTION_PAYMENT_SUBMITTED',
        entityType: 'SUBSCRIPTION_PAYMENT',
        entityId: saved.id,
        newValue: `NGN ${amountNgn.toLocaleString()} (${billingCycle}, Pending Review)`,
        details: `Submitted payment evidence for ${planName} to ${settings.paymentBankName} (${settings.paymentAccountNumber}).`,
      });

      return mapSubscriptionPayment(saved);
    } catch (err) {
      wrapDbError('submitSubscriptionPayment', err);
    }
  },

  // ==========================================
  // REFERRAL PORTAL (USER-FACING)
  // ==========================================

  async getReferrerDashboardForUser(userId: string): Promise<{
    referrer: Referrer | null;
    commissions: ReferralCommission[];
    referredCompaniesCount: number;
    referredCompanies: Array<{ id: string; name: string; code: string; subscriptionStatus: string; createdAt: string }>;
    commissionPercentage: number;
  }> {
    try {
      await ensureLegacyDataMigrated();
      const [refRows, settings] = await Promise.all([
        db.select().from(referrers).where(eq(referrers.userId, userId)).limit(1),
        this.getPlatformSettings(),
      ]);

      const referrer = refRows[0] ? mapReferrer(refRows[0]) : null;
      if (!referrer) {
        return {
          referrer: null,
          commissions: [],
          referredCompaniesCount: 0,
          referredCompanies: [],
          commissionPercentage: Number(settings.commissionPercentage),
        };
      }

      const [commRows, refCompanyRows] = await Promise.all([
        db
          .select()
          .from(referralCommissions)
          .where(eq(referralCommissions.referrerId, referrer.id))
          .orderBy(desc(referralCommissions.earnedAt)),
        db
          .select()
          .from(companies)
          .where(eq(companies.referredByReferrerId, referrer.id))
          .orderBy(desc(companies.createdAt)),
      ]);

      return {
        referrer,
        commissions: commRows.map(mapReferralCommission),
        referredCompaniesCount: refCompanyRows.length,
        referredCompanies: refCompanyRows.map((c) => ({
          id: c.id,
          name: c.name,
          code: c.code,
          subscriptionStatus: computeSubscriptionInfo(mapCompany(c), settings).effectiveStatus,
          createdAt: c.createdAt,
        })),
        commissionPercentage: Number(settings.commissionPercentage),
      };
    } catch (err) {
      wrapDbError('getReferrerDashboardForUser', err);
    }
  },

  async validateReferralCodePublic(code: string): Promise<{
    valid: boolean;
    referralCode?: string;
    referrerUsername?: string;
  }> {
    try {
      await ensureLegacyDataMigrated();
      const cleanCode = (code || '').trim().toUpperCase();
      if (!cleanCode) return { valid: false };

      const rows = await db
        .select({
          referralCode: referrers.referralCode,
          stoqwiseUsername: referrers.stoqwiseUsername,
        })
        .from(referrers)
        .where(and(eq(sql`UPPER(${referrers.referralCode})`, cleanCode), eq(referrers.status, 'approved')))
        .limit(1);

      if (!rows[0]) {
        return { valid: false };
      }

      return {
        valid: true,
        referralCode: rows[0].referralCode || cleanCode,
        referrerUsername: rows[0].stoqwiseUsername,
      };
    } catch (err) {
      wrapDbError('validateReferralCodePublic', err);
    }
  },

  async checkReferrerUsernameAvailability(
    username: string,
    currentUserId?: string
  ): Promise<{ available: boolean; username: string; error?: string }> {
    try {
      await ensureLegacyDataMigrated();
      const cleanUsername = normalizeUsername(username || '').toLowerCase();
      if (!isValidUsername(cleanUsername)) {
        return {
          available: false,
          username: cleanUsername,
          error: 'STOQWISE username must be 3–30 characters using only letters, numbers, dots, or underscores.',
        };
      }

      const existingRows = await db
        .select({
          id: referrers.id,
          userId: referrers.userId,
          status: referrers.status,
        })
        .from(referrers)
        .where(eq(sql`LOWER(${referrers.stoqwiseUsername})`, cleanUsername))
        .limit(1);

      const taken = existingRows[0];
      if (taken && !(currentUserId && taken.userId === currentUserId && taken.status === 'rejected')) {
        return {
          available: false,
          username: cleanUsername,
          error: `The STOQWISE username '@${cleanUsername}' is already taken by another referrer. Please choose a different username.`,
        };
      }

      return { available: true, username: cleanUsername };
    } catch (err) {
      wrapDbError('checkReferrerUsernameAvailability', err);
    }
  },

  async applyAsReferrer(params: {
    userId: string;
    stoqwiseUsername: string;
    fullLegalName: string;
    phoneNumber: string;
    bankName: string;
    bankAccountName: string;
    bankAccountNumber: string;
    acceptedTerms: boolean;
  }): Promise<Referrer> {
    try {
      await ensureLegacyDataMigrated();
      const user = await this.getUserById(params.userId);
      if (!user) {
        throw new ValidationError('Registered STOQWISE user account not found.', 404);
      }

      const cleanUsername = normalizeUsername(params.stoqwiseUsername || user.username || '').toLowerCase();
      if (!cleanUsername || !isValidUsername(cleanUsername)) {
        throw new ValidationError(
          'Please choose a valid STOQWISE username (3–30 characters using letters, numbers, dots, or underscores).'
        );
      }

      if (!params.acceptedTerms) {
        throw new ValidationError('You must accept the STOQWISE referral terms to apply.');
      }
      if (
        !params.fullLegalName?.trim() ||
        !params.phoneNumber?.trim() ||
        !params.bankName?.trim() ||
        !params.bankAccountName?.trim() ||
        !params.bankAccountNumber?.trim()
      ) {
        throw new ValidationError('Full legal name, STOQWISE username, phone number, bank name, account name, and account number are all required.');
      }

      return await db.transaction(async (tx) => {
        const existingForUser = await tx
          .select()
          .from(referrers)
          .where(eq(referrers.userId, user.id))
          .limit(1);

        if (existingForUser[0] && existingForUser[0].status !== 'rejected') {
          throw new ConflictError('You have already submitted a referral partner application.');
        }

        const existingUsernameRows = await tx
          .select({ id: referrers.id, userId: referrers.userId })
          .from(referrers)
          .where(eq(sql`LOWER(${referrers.stoqwiseUsername})`, cleanUsername))
          .limit(1);

        if (
          existingUsernameRows[0] &&
          (!existingForUser[0] || existingUsernameRows[0].id !== existingForUser[0].id)
        ) {
          throw new ConflictError(
            `The STOQWISE username '@${cleanUsername}' is already registered by another referrer. Please choose a different username.`
          );
        }

        const now = new Date().toISOString();
        let savedRow: typeof referrers.$inferSelect;

        if (existingForUser[0] && existingForUser[0].status === 'rejected') {
          const [resubmitted] = await tx
            .update(referrers)
            .set({
              stoqwiseUsername: cleanUsername,
              fullLegalName: params.fullLegalName.trim(),
              phoneNumber: params.phoneNumber.trim(),
              bankName: params.bankName.trim(),
              bankAccountName: params.bankAccountName.trim(),
              bankAccountNumber: params.bankAccountNumber.trim(),
              acceptedTerms: true,
              acceptedTermsAt: now,
              status: 'pending',
              rejectionReason: null,
              reviewedAt: null,
            })
            .where(eq(referrers.id, existingForUser[0].id))
            .returning();
          savedRow = resubmitted;
        } else {
          const [created] = await tx
            .insert(referrers)
            .values({
              id: `ref_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
              userId: user.id,
              companyId: user.companyId,
              stoqwiseUsername: cleanUsername,
              fullLegalName: params.fullLegalName.trim(),
              phoneNumber: params.phoneNumber.trim(),
              bankName: params.bankName.trim(),
              bankAccountName: params.bankAccountName.trim(),
              bankAccountNumber: params.bankAccountNumber.trim(),
              acceptedTerms: true,
              acceptedTermsAt: now,
              status: 'pending',
              createdAt: now,
            })
            .returning();
          savedRow = created;
        }

        if (!user.username) {
          await tx
            .update(users)
            .set({ username: cleanUsername })
            .where(eq(users.id, user.id));
        }

        return mapReferrer(savedRow);
      });
    } catch (err: any) {
      if (err?.code === '23505') {
        const constraint = String(err.constraint || '');
        if (constraint.includes('stoqwise_username')) {
          throw new ConflictError(
            'That STOQWISE username is already registered by another referrer. Please choose another username.'
          );
        }
        if (constraint.includes('user_id')) {
          throw new ConflictError('You have already submitted a referral partner application.');
        }
      }
      wrapDbError('applyAsReferrer', err);
    }
  },

  // ==========================================
  // PRIVATE PLATFORM OWNER ADMIN OPERATIONS
  // ==========================================

  async getAdminAuthStatus(): Promise<{ setupCompleted: boolean; setupTokenRequired: boolean }> {
    const settings = await this.getPlatformSettings();
    return {
      setupCompleted: !!settings.ownerSetupCompleted,
      setupTokenRequired: !!(process.env.ADMIN_SETUP_TOKEN && process.env.ADMIN_SETUP_TOKEN.trim()),
    };
  },

  async setupPlatformOwner(params: {
    password: string;
    confirmPassword: string;
    setupToken?: string;
    ownerEmail?: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<{ token: string; expiresAt: string }> {
    try {
      await ensureLegacyDataMigrated();
      await ensurePlatformInitialized();

      const requiredToken = process.env.ADMIN_SETUP_TOKEN?.trim();
      if (requiredToken) {
        const provided = (params.setupToken || '').trim();
        const a = Buffer.from(provided);
        const b = Buffer.from(requiredToken);
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
          throw new ValidationError('Invalid admin setup authorization token.', 403);
        }
      }

      if (!params.password || params.password.length < 8) {
        throw new ValidationError('Owner password must be at least 8 characters long.');
      }
      if (params.password !== params.confirmPassword) {
        throw new ValidationError('Password confirmation does not match.');
      }

      const { hash, salt } = hashAdminPassword(params.password);
      const now = new Date().toISOString();
      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = sha256Hex(rawToken);
      const expiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();

      await db.transaction(async (tx) => {
        const updated = await tx
          .update(platformSettings)
          .set({
            ownerEmail: params.ownerEmail?.trim().toLowerCase() || null,
            ownerPasswordHash: hash,
            ownerPasswordSalt: salt,
            ownerSetupCompleted: true,
            ownerSetupCompletedAt: now,
            ownerPasswordUpdatedAt: now,
            updatedAt: now,
          })
          .where(and(eq(platformSettings.id, 'default'), eq(platformSettings.ownerSetupCompleted, false)))
          .returning();

        if (updated.length === 0) {
          throw new ConflictError('Owner admin account has already been configured. Please sign in instead.');
        }

        await tx.insert(adminSessions).values({
          tokenHash,
          createdAt: now,
          expiresAt,
          lastSeenAt: now,
          ipAddress: params.ipAddress || '',
          userAgent: params.userAgent || '',
        });

        await tx.insert(adminActivityLogs).values({
          id: `admlog_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
          action: 'OWNER_SETUP_COMPLETED',
          entityType: 'PLATFORM_ADMIN',
          entityId: 'default',
          details: 'Platform owner completed initial password setup for the private admin dashboard.',
          timestamp: now,
        });
      });

      return { token: rawToken, expiresAt };
    } catch (err) {
      wrapDbError('setupPlatformOwner', err);
    }
  },

  async loginPlatformAdmin(params: {
    password: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<{ token: string; expiresAt: string }> {
    try {
      await ensureLegacyDataMigrated();
      const settings = await this.getPlatformSettings();
      if (!settings.ownerSetupCompleted || !settings.ownerPasswordHash || !settings.ownerPasswordSalt) {
        throw new ValidationError('Admin password has not been set up yet. Complete first-time setup first.', 400);
      }
      if (!verifyAdminPassword(params.password, settings.ownerPasswordHash, settings.ownerPasswordSalt)) {
        throw new ValidationError('Invalid owner password.', 401);
      }

      const now = new Date().toISOString();
      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = sha256Hex(rawToken);
      const expiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();

      await db.insert(adminSessions).values({
        tokenHash,
        createdAt: now,
        expiresAt,
        lastSeenAt: now,
        ipAddress: params.ipAddress || '',
        userAgent: params.userAgent || '',
      });

      return { token: rawToken, expiresAt };
    } catch (err) {
      wrapDbError('loginPlatformAdmin', err);
    }
  },

  async verifyAdminSessionToken(rawToken: string): Promise<boolean> {
    try {
      if (!rawToken) return false;
      await ensureLegacyDataMigrated();
      const tokenHash = sha256Hex(rawToken);
      const rows = await db
        .select()
        .from(adminSessions)
        .where(eq(adminSessions.tokenHash, tokenHash))
        .limit(1);
      const sess = rows[0];
      if (!sess) return false;
      if (Date.now() > new Date(sess.expiresAt).getTime()) {
        await db.delete(adminSessions).where(eq(adminSessions.tokenHash, tokenHash));
        return false;
      }
      await db
        .update(adminSessions)
        .set({ lastSeenAt: new Date().toISOString() })
        .where(eq(adminSessions.tokenHash, tokenHash));
      return true;
    } catch (err) {
      return false;
    }
  },

  async logoutAdminSessionToken(rawToken: string): Promise<void> {
    if (!rawToken) return;
    await db.delete(adminSessions).where(eq(adminSessions.tokenHash, sha256Hex(rawToken)));
  },

  async changePlatformAdminPassword(params: {
    currentPassword: string;
    newPassword: string;
    confirmNewPassword: string;
  }): Promise<void> {
    try {
      await ensureLegacyDataMigrated();
      const settings = await this.getPlatformSettings();
      if (!settings.ownerSetupCompleted || !settings.ownerPasswordHash || !settings.ownerPasswordSalt) {
        throw new ValidationError('Owner account is not configured.', 400);
      }
      if (!verifyAdminPassword(params.currentPassword, settings.ownerPasswordHash, settings.ownerPasswordSalt)) {
        throw new ValidationError('Current password is incorrect.', 400);
      }
      if (!params.newPassword || params.newPassword.length < 8) {
        throw new ValidationError('New password must be at least 8 characters long.');
      }
      if (params.newPassword !== params.confirmNewPassword) {
        throw new ValidationError('New password and confirmation do not match.');
      }

      const { hash, salt } = hashAdminPassword(params.newPassword);
      const now = new Date().toISOString();

      await db.transaction(async (tx) => {
        await tx
          .update(platformSettings)
          .set({
            ownerPasswordHash: hash,
            ownerPasswordSalt: salt,
            ownerPasswordUpdatedAt: now,
            updatedAt: now,
          })
          .where(eq(platformSettings.id, 'default'));

        await tx.insert(adminActivityLogs).values({
          id: `admlog_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
          action: 'OWNER_PASSWORD_CHANGED',
          entityType: 'PLATFORM_ADMIN',
          entityId: 'default',
          details: 'Platform owner changed the private admin dashboard password.',
          timestamp: now,
        });
      });
    } catch (err) {
      wrapDbError('changePlatformAdminPassword', err);
    }
  },

  async logAdminActivity(params: {
    action: string;
    entityType: string;
    entityId: string;
    details: string;
    previousValue?: string | null;
    newValue?: string | null;
    performedBy?: string | null;
    metadata?: Record<string, any>;
  }): Promise<void> {
    await db.insert(adminActivityLogs).values({
      id: `admlog_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      details: params.details,
      previousValue: params.previousValue ?? null,
      newValue: params.newValue ?? null,
      performedBy: params.performedBy ?? 'Platform Owner',
      metadata: params.metadata ?? null,
      timestamp: new Date().toISOString(),
    });
  },

  async getAdminOverview() {
    try {
      await ensureLegacyDataMigrated();
      const [allCompRows, allUsers, allPayments, allCommissions, allConsignments, allCollections, allReferrers, settings] =
        await Promise.all([
          db.select().from(companies),
          db.select({
            id: users.id,
            companyId: users.companyId,
            status: users.status,
            createdAt: users.createdAt,
            lastLoginAt: users.lastLoginAt,
          }).from(users),
          db.select().from(subscriptionPayments),
          db.select().from(referralCommissions),
          db.select({
            id: consignments.id,
            companyId: consignments.companyId,
            parcelCount: consignments.parcelCount,
            collectedCount: consignments.collectedCount,
            remainingCount: consignments.remainingCount,
            status: consignments.status,
            createdAt: consignments.createdAt,
            updatedAt: consignments.updatedAt,
          }).from(consignments),
          db.select({
            id: collections.id,
            companyId: collections.companyId,
            quantityCollected: collections.quantityCollected,
            timestamp: collections.timestamp,
          }).from(collections),
          db.select().from(referrers),
          this.getPlatformSettings(),
        ]);

      const now = new Date();
      const nowMs = now.getTime();
      const todayPrefix = now.toISOString().slice(0, 10);
      const monthPrefix = now.toISOString().slice(0, 7);
      const thirtyDaysAgoMs = nowMs - 30 * DAY_MS;

      // Start of current week (Monday 00:00 UTC)
      const weekStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
      const dayOfWeek = weekStart.getUTCDay(); // 0=Sun..6=Sat
      const diffToMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
      weekStart.setUTCDate(weekStart.getUTCDate() - diffToMonday);
      const weekStartIso = weekStart.toISOString();

      // Track last activity timestamp per company
      const lastActivityMap = new Map<string, number>();
      const bumpActivity = (cid: string, iso?: string | null) => {
        if (!iso) return;
        const ms = new Date(iso).getTime();
        if (!isNaN(ms)) {
          const prev = lastActivityMap.get(cid) || 0;
          if (ms > prev) lastActivityMap.set(cid, ms);
        }
      };

      for (const u of allUsers) bumpActivity(u.companyId, u.lastLoginAt || u.createdAt);
      for (const c of allConsignments) bumpActivity(c.companyId, c.updatedAt || c.createdAt);
      for (const col of allCollections) bumpActivity(col.companyId, col.timestamp);

      let trialCount = 0;
      let activeProCount = 0;
      let expiredCount = 0;
      let suspendedCount = 0;
      let activeCompaniesCount = 0;
      let inactiveCompaniesCount = 0;

      const suspendedCompanyIds = new Set<string>();

      for (const row of allCompRows) {
        const comp = mapCompany(row);
        const sub = computeSubscriptionInfo(comp, settings);
        if (sub.effectiveStatus === 'trial') trialCount++;
        else if (sub.effectiveStatus === 'active') activeProCount++;
        else if (sub.effectiveStatus === 'expired') expiredCount++;
        else if (sub.effectiveStatus === 'suspended') {
          suspendedCount++;
          suspendedCompanyIds.add(comp.id);
        }

        const lastActMs = lastActivityMap.get(comp.id) || new Date(comp.createdAt).getTime();
        const isRecentlyActiveOrNew = lastActMs >= thirtyDaysAgoMs || new Date(comp.createdAt).getTime() >= thirtyDaysAgoMs;

        if (sub.effectiveStatus !== 'suspended') {
          if (sub.hasFullAccess && isRecentlyActiveOrNew) {
            activeCompaniesCount++;
          } else {
            inactiveCompaniesCount++;
          }
        }
      }

      // User stats
      const totalUsers = allUsers.length;
      const activeUsers = allUsers.filter(
        (u) => (u.status || 'active') === 'active' && !suspendedCompanyIds.has(u.companyId)
      ).length;
      const newUsersToday = allUsers.filter((u) => (u.createdAt || '').startsWith(todayPrefix)).length;
      const newUsersThisMonth = allUsers.filter((u) => (u.createdAt || '').startsWith(monthPrefix)).length;

      // Consignment & Parcel stats
      const totalConsignments = allConsignments.length;
      const registeredTodayConsignments = allConsignments.filter((c) => (c.createdAt || '').startsWith(todayPrefix));
      const consignmentsThisWeek = allConsignments.filter((c) => (c.createdAt || '') >= weekStartIso).length;
      const consignmentsThisMonth = allConsignments.filter((c) => (c.createdAt || '').startsWith(monthPrefix));

      const totalParcels = allConsignments.reduce((s, c) => s + Number(c.parcelCount || 0), 0);
      const registeredTodayParcels = registeredTodayConsignments.reduce((s, c) => s + Number(c.parcelCount || 0), 0);
      const parcelsReceivedThisMonth = consignmentsThisMonth.reduce((s, c) => s + Number(c.parcelCount || 0), 0);

      const totalParcelsCollected = allConsignments.reduce((s, c) => s + Number(c.collectedCount || 0), 0);
      const parcelsCollectedToday = allCollections
        .filter((col) => (col.timestamp || '').startsWith(todayPrefix))
        .reduce((s, col) => s + Number(col.quantityCollected || 0), 0);
      const parcelsCollectedThisMonth = allCollections
        .filter((col) => (col.timestamp || '').startsWith(monthPrefix))
        .reduce((s, col) => s + Number(col.quantityCollected || 0), 0);
      const pendingCollections = allConsignments.reduce((s, c) => s + Math.max(0, Number(c.remainingCount || 0)), 0);

      // Financial stats
      const pendingPayments = allPayments.filter((p) => p.status === 'pending');
      const approvedPayments = allPayments.filter((p) => p.status === 'approved');
      const totalRevenueNgn = approvedPayments.reduce((s, p) => s + Number(p.amountNgn || 0), 0);
      const revenueTodayNgn = approvedPayments
        .filter((p) => (p.reviewedAt || p.createdAt || '').startsWith(todayPrefix))
        .reduce((s, p) => s + Number(p.amountNgn || 0), 0);
      const revenueThisMonthNgn = approvedPayments
        .filter((p) => (p.reviewedAt || p.createdAt || '').startsWith(monthPrefix))
        .reduce((s, p) => s + Number(p.amountNgn || 0), 0);

      // Referral stats
      const unpaidCommissions = allCommissions.filter((c) => c.status === 'not_paid');
      const paidCommissions = allCommissions.filter((c) => c.status === 'paid');
      const pendingCommissionsNgn = unpaidCommissions.reduce((s, c) => s + Number(c.commissionAmountNgn || 0), 0);
      const paidCommissionsNgn = paidCommissions.reduce(
        (s, c) => s + Number(c.amountPaidNgn ?? c.commissionAmountNgn ?? 0),
        0
      );
      const referredCompanyIds = new Set(allCompRows.filter((c) => !!c.referredByReferrerId).map((c) => c.id));
      const paidReferredCompanyIds = new Set(
        approvedPayments.filter((p) => referredCompanyIds.has(p.companyId)).map((p) => p.companyId)
      );

      return {
        totalCompanies: allCompRows.length,
        activeCompanies: activeCompaniesCount,
        inactiveCompanies: inactiveCompaniesCount,
        trialCompanies: trialCount,
        activeProCompanies: activeProCount,
        expiredCompanies: expiredCount,
        suspendedCompanies: suspendedCount,
        pendingPaymentsCount: pendingPayments.length,
        approvedPaymentsCount: approvedPayments.length,
        totalSubscriptionRevenueNgn: totalRevenueNgn,
        pendingCommissionsCount: unpaidCommissions.length,
        pendingCommissionsNgn,
        paidCommissionsCount: paidCommissions.length,
        paidCommissionsNgn,
        totalReferrersCount: allReferrers.length,
        pendingReferrersCount: allReferrers.filter((r) => r.status === 'pending').length,
        approvedReferrersCount: allReferrers.filter((r) => r.status === 'approved').length,
        userStats: {
          totalUsers,
          activeUsers,
          newUsersToday,
          newUsersThisMonth,
        },
        parcelStats: {
          totalConsignments,
          totalParcels,
          registeredTodayConsignments: registeredTodayConsignments.length,
          consignmentsThisWeek,
          consignmentsThisMonth: consignmentsThisMonth.length,
          registeredTodayParcels,
          parcelsReceivedThisMonth,
          totalParcelsCollected,
          parcelsCollectedToday,
          parcelsCollectedThisMonth,
          pendingCollections,
          inStorageCount: allConsignments.filter(
            (c) => c.status === 'in_storage' || c.status === 'partially_collected'
          ).length,
          collectedCount: allConsignments.filter((c) => c.status === 'collected').length,
        },
        financialStats: {
          totalSubscriptionRevenueNgn: totalRevenueNgn,
          revenueTodayNgn,
          revenueThisMonthNgn,
          totalPaidSubscriptions: approvedPayments.length,
        },
        referralStats: {
          totalReferralsCount: referredCompanyIds.size,
          successfulReferralsCount: paidReferredCompanyIds.size,
          totalReferralExpenditureNgn: pendingCommissionsNgn + paidCommissionsNgn,
        },
        settings: {
          proPriceNgn: settings.proPriceNgn,
          annualPriceNgn: settings.annualPriceNgn,
          businessPriceNgn: settings.businessPriceNgn ?? 15000,
          businessAnnualPriceNgn: settings.businessAnnualPriceNgn ?? 150000,
          trialDays: settings.trialDays,
          commissionPercentage: Number(settings.commissionPercentage),
          paymentBankName: settings.paymentBankName,
          paymentAccountName: settings.paymentAccountName,
          paymentAccountNumber: settings.paymentAccountNumber,
        },
      };
    } catch (err) {
      wrapDbError('getAdminOverview', err);
    }
  },

  async getAdminCompanies(search?: string) {
    try {
      await ensureLegacyDataMigrated();
      const [compRows, consignmentRows, userRows, paymentRows, collectionRows, settings] = await Promise.all([
        db.select().from(companies).orderBy(desc(companies.createdAt)),
        db.select({
          companyId: consignments.companyId,
          parcelCount: consignments.parcelCount,
          collectedCount: consignments.collectedCount,
          remainingCount: consignments.remainingCount,
          createdAt: consignments.createdAt,
          updatedAt: consignments.updatedAt,
        }).from(consignments),
        db.select({
          companyId: users.companyId,
          createdAt: users.createdAt,
          lastLoginAt: users.lastLoginAt,
        }).from(users),
        db.select({
          companyId: subscriptionPayments.companyId,
          status: subscriptionPayments.status,
          amountNgn: subscriptionPayments.amountNgn,
          createdAt: subscriptionPayments.createdAt,
        }).from(subscriptionPayments).orderBy(desc(subscriptionPayments.createdAt)),
        db.select({
          companyId: collections.companyId,
          timestamp: collections.timestamp,
        }).from(collections),
        this.getPlatformSettings(),
      ]);

      const parcelMap = new Map<
        string,
        { consignments: number; parcels: number; collected: number; remaining: number; lastAct: string }
      >();
      for (const c of consignmentRows) {
        const cur = parcelMap.get(c.companyId) || {
          consignments: 0,
          parcels: 0,
          collected: 0,
          remaining: 0,
          lastAct: '',
        };
        cur.consignments += 1;
        cur.parcels += Number(c.parcelCount || 0);
        cur.collected += Number(c.collectedCount || 0);
        cur.remaining += Number(c.remainingCount || 0);
        const ts = c.updatedAt || c.createdAt || '';
        if (ts > cur.lastAct) cur.lastAct = ts;
        parcelMap.set(c.companyId, cur);
      }

      const staffCountMap = new Map<string, number>();
      const lastActivityMap = new Map<string, string>();
      const bump = (cid: string, ts?: string | null) => {
        if (!ts) return;
        const prev = lastActivityMap.get(cid) || '';
        if (ts > prev) lastActivityMap.set(cid, ts);
      };

      for (const u of userRows) {
        staffCountMap.set(u.companyId, (staffCountMap.get(u.companyId) || 0) + 1);
        bump(u.companyId, u.lastLoginAt || u.createdAt);
      }
      for (const col of collectionRows) {
        bump(col.companyId, col.timestamp);
      }

      const latestPaymentMap = new Map<string, { status: string; amountNgn: number; createdAt: string }>();
      for (const p of paymentRows) {
        if (!latestPaymentMap.has(p.companyId)) {
          latestPaymentMap.set(p.companyId, {
            status: p.status,
            amountNgn: p.amountNgn,
            createdAt: p.createdAt,
          });
        }
      }

      const q = (search || '').trim().toLowerCase();
      return compRows
        .map((r) => {
          const comp = mapCompany(r);
          const sub = computeSubscriptionInfo(comp, settings);
          const counts = parcelMap.get(comp.id) || {
            consignments: 0,
            parcels: 0,
            collected: 0,
            remaining: 0,
            lastAct: '',
          };
          bump(comp.id, counts.lastAct);
          const latestPay = latestPaymentMap.get(comp.id) || null;
          return {
            ...comp,
            subscription: sub,
            consignmentCount: counts.consignments,
            parcelCount: counts.parcels,
            collectedParcelsCount: counts.collected,
            pendingCollectionsCount: counts.remaining,
            staffCount: staffCountMap.get(comp.id) || 0,
            lastActivityAt: lastActivityMap.get(comp.id) || comp.createdAt,
            latestPaymentStatus: latestPay?.status || 'none',
            latestPaymentAmountNgn: latestPay?.amountNgn || 0,
            latestPaymentDate: latestPay?.createdAt || null,
          };
        })
        .filter((c) => {
          if (!q) return true;
          return (
            c.name.toLowerCase().includes(q) ||
            (c.code || '').toLowerCase().includes(q) ||
            c.contactEmail.toLowerCase().includes(q) ||
            (c.state || '').toLowerCase().includes(q)
          );
        });
    } catch (err) {
      wrapDbError('getAdminCompanies', err);
    }
  },

  async adminSuspendCompany(companyId: string, reason?: string, performedBy = 'Platform Owner'): Promise<Company> {
    try {
      await ensureLegacyDataMigrated();
      const prevRows = await db.select().from(companies).where(eq(companies.id, companyId)).limit(1);
      if (!prevRows[0]) throw new ValidationError('Company not found.', 404);
      const prevStatus = prevRows[0].isSuspended ? 'suspended' : prevRows[0].subscriptionStatus;

      const now = new Date().toISOString();
      const [updated] = await db
        .update(companies)
        .set({
          isSuspended: true,
          suspendedAt: now,
          suspendedReason: reason?.trim() || 'Suspended by platform owner.',
        })
        .where(eq(companies.id, companyId))
        .returning();

      await this.logAdminActivity({
        action: 'COMPANY_SUSPENDED',
        entityType: 'COMPANY',
        entityId: updated.id,
        previousValue: `status=${prevStatus}`,
        newValue: `status=suspended (${updated.suspendedReason})`,
        performedBy,
        details: `Suspended company '${updated.name}' (${updated.code}). Reason: ${updated.suspendedReason}`,
      });

      return mapCompany(updated);
    } catch (err) {
      wrapDbError('adminSuspendCompany', err);
    }
  },

  async adminReactivateCompany(companyId: string, performedBy = 'Platform Owner'): Promise<Company> {
    try {
      await ensureLegacyDataMigrated();
      const prevRows = await db.select().from(companies).where(eq(companies.id, companyId)).limit(1);
      if (!prevRows[0]) throw new ValidationError('Company not found.', 404);

      const [updated] = await db
        .update(companies)
        .set({
          isSuspended: false,
          suspendedAt: null,
          suspendedReason: null,
        })
        .where(eq(companies.id, companyId))
        .returning();

      await this.logAdminActivity({
        action: 'COMPANY_REACTIVATED',
        entityType: 'COMPANY',
        entityId: updated.id,
        previousValue: 'status=suspended',
        newValue: `status=${updated.subscriptionStatus}`,
        performedBy,
        details: `Reactivated company '${updated.name}' (${updated.code}).`,
      });

      return mapCompany(updated);
    } catch (err) {
      wrapDbError('adminReactivateCompany', err);
    }
  },

  async getAdminPayments(statusFilter?: string) {
    try {
      await ensureLegacyDataMigrated();
      const [payRows, commRows, refRows] = await Promise.all([
        db.select().from(subscriptionPayments).orderBy(desc(subscriptionPayments.createdAt)),
        db.select().from(referralCommissions),
        db.select().from(referrers),
      ]);

      const commByPaymentId = new Map(commRows.map((c) => [c.paymentTransactionId, mapReferralCommission(c)]));
      const refById = new Map(refRows.map((r) => [r.id, mapReferrer(r)]));

      return payRows
        .filter((p) => !statusFilter || statusFilter === 'all' || p.status === statusFilter)
        .map((p) => {
          const payment = mapSubscriptionPayment(p);
          const commission = commByPaymentId.get(payment.id) || null;
          const referrer = payment.referredByReferrerId ? refById.get(payment.referredByReferrerId) || null : null;
          return {
            ...payment,
            isReferred: !!(payment.referredByReferrerId || commission),
            commission,
            referrer,
          };
        });
    } catch (err) {
      wrapDbError('getAdminPayments', err);
    }
  },

  async adminApprovePayment(paymentId: string, performedBy = 'Platform Owner'): Promise<{
    payment: SubscriptionPayment;
    company: Company;
    commission: ReferralCommission | null;
  }> {
    try {
      await ensureLegacyDataMigrated();
      return await db.transaction(async (tx) => {
        const payRows = await tx
          .select()
          .from(subscriptionPayments)
          .where(eq(subscriptionPayments.id, paymentId))
          .limit(1);
        const paymentRow = payRows[0];
        if (!paymentRow) throw new ValidationError('Payment record not found.', 404);
        if (paymentRow.status !== 'pending') {
          throw new ConflictError(`This payment has already been marked as ${paymentRow.status}.`);
        }

        const compRows = await tx
          .select()
          .from(companies)
          .where(eq(companies.id, paymentRow.companyId))
          .limit(1);
        const companyRow = compRows[0];
        if (!companyRow) throw new ValidationError('Associated company not found.', 404);

        const settingsRows = await tx.select().from(platformSettings).where(eq(platformSettings.id, 'default')).limit(1);
        const settings = settingsRows[0];
        const now = new Date().toISOString();
        const nowMs = Date.now();

        const billingCycle: BillingCycle = paymentRow.billingCycle === 'annual' ? 'annual' : 'monthly';
        const durationDays = paymentRow.durationDays || (billingCycle === 'annual' ? 365 : 30);

        // Extend from existing active subscription end date if renewing early, else start immediately
        const existingEndMs = companyRow.subscriptionEndsAt ? new Date(companyRow.subscriptionEndsAt).getTime() : 0;
        const startAt = existingEndMs > nowMs ? companyRow.subscriptionEndsAt! : now;
        const endAt = addDaysIso(startAt, durationDays);

        const [updatedPayment] = await tx
          .update(subscriptionPayments)
          .set({
            status: 'approved',
            subscriptionStartAt: startAt,
            subscriptionEndAt: endAt,
            reviewedAt: now,
          })
          .where(and(eq(subscriptionPayments.id, paymentId), eq(subscriptionPayments.status, 'pending')))
          .returning();

        if (!updatedPayment) {
          throw new ConflictError('Payment status changed concurrently. Refresh and try again.');
        }

        const approvedTier: SubscriptionTier = normalizeSubscriptionTier(paymentRow.planTier);
        const [updatedCompany] = await tx
          .update(companies)
          .set({
            subscriptionStatus: 'active',
            subscriptionPlanType: billingCycle,
            subscriptionTier: approvedTier,
            subscriptionStartsAt:
              companyRow.subscriptionStartsAt && existingEndMs > nowMs ? companyRow.subscriptionStartsAt : startAt,
            subscriptionEndsAt: endAt,
          })
          .where(eq(companies.id, companyRow.id))
          .returning();

        // Check if company was referred by an approved referrer
        let createdCommission: ReferralCommission | null = null;
        const refId = companyRow.referredByReferrerId || paymentRow.referredByReferrerId;
        if (refId) {
          const refRows = await tx
            .select()
            .from(referrers)
            .where(and(eq(referrers.id, refId), eq(referrers.status, 'approved')))
            .limit(1);
          const referrer = refRows[0];

          if (referrer) {
            const pct = Number(settings?.commissionPercentage ?? 30);
            const commissionAmount = Math.round((Number(paymentRow.amountNgn) * pct) / 100);

            const [savedCommission] = await tx
              .insert(referralCommissions)
              .values({
                id: `comm_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
                referrerId: referrer.id,
                referrerLegalName: referrer.fullLegalName,
                referrerUsername: referrer.stoqwiseUsername,
                referrerPhone: referrer.phoneNumber,
                referrerBankName: referrer.bankName,
                referrerBankAccountName: referrer.bankAccountName,
                referrerBankAccountNumber: referrer.bankAccountNumber,
                referredCompanyId: companyRow.id,
                referredCompanyName: companyRow.name,
                referredCompanyCode: companyRow.code,
                paymentTransactionId: paymentRow.id,
                paymentAmountNgn: paymentRow.amountNgn,
                paymentDate: paymentRow.createdAt,
                commissionPercentage: pct,
                commissionAmountNgn: commissionAmount,
                status: 'not_paid',
                earnedAt: now,
                updatedAt: now,
              })
              .onConflictDoNothing({ target: referralCommissions.paymentTransactionId })
              .returning();

            if (savedCommission) {
              createdCommission = mapReferralCommission(savedCommission);
            }
          }
        }

        await tx.insert(adminActivityLogs).values([
          {
            id: `admlog_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
            action: 'PAYMENT_APPROVED',
            entityType: 'SUBSCRIPTION_PAYMENT',
            entityId: paymentId,
            previousValue: 'status=pending',
            newValue: `status=approved (NGN ${paymentRow.amountNgn.toLocaleString()}, ${billingCycle}, ${durationDays}d)`,
            performedBy,
            details: `Approved NGN ${paymentRow.amountNgn.toLocaleString()} ${paymentRow.planName} payment for '${companyRow.name}' (${companyRow.code}).${createdCommission ? ` Created ${createdCommission.commissionPercentage}% commission (NGN ${createdCommission.commissionAmountNgn.toLocaleString()}) for @${createdCommission.referrerUsername}.` : ''}`,
            timestamp: now,
          },
          {
            id: `admlog_${Date.now() + 1}_${Math.floor(Math.random() * 10000)}`,
            action: 'SUBSCRIPTION_ACTIVATED',
            entityType: 'COMPANY',
            entityId: companyRow.id,
            previousValue: `status=${companyRow.subscriptionStatus}, endsAt=${companyRow.subscriptionEndsAt || 'none'}`,
            newValue: `status=active (${billingCycle}), endsAt=${endAt}`,
            performedBy,
            details: `Activated ${paymentRow.planName} for '${companyRow.name}' (${companyRow.code}) until ${endAt}.`,
            timestamp: now,
          },
        ]);

        await tx.insert(auditLogs).values({
          id: `aud_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
          companyId: companyRow.id,
          userId: 'platform_owner',
          userName: 'STOQWISE Billing',
          action: 'SUBSCRIPTION_ACTIVATED',
          entityType: 'COMPANY',
          entityId: companyRow.id,
          newValue: `${paymentRow.planName} active until ${endAt}`,
          details: `Payment ${paymentId} approved. ${paymentRow.planName} subscription active for ${durationDays} days.`,
          timestamp: now,
        });

        return {
          payment: mapSubscriptionPayment(updatedPayment),
          company: mapCompany(updatedCompany),
          commission: createdCommission,
        };
      });
    } catch (err) {
      wrapDbError('adminApprovePayment', err);
    }
  },

  async adminRejectPayment(paymentId: string, reason?: string, performedBy = 'Platform Owner'): Promise<SubscriptionPayment> {
    try {
      await ensureLegacyDataMigrated();
      const now = new Date().toISOString();
      const payRows = await db.select().from(subscriptionPayments).where(eq(subscriptionPayments.id, paymentId)).limit(1);
      if (!payRows[0]) throw new ValidationError('Payment record not found.', 404);
      if (payRows[0].status !== 'pending') {
        throw new ConflictError(`This payment has already been marked as ${payRows[0].status}.`);
      }

      const [updated] = await db
        .update(subscriptionPayments)
        .set({
          status: 'rejected',
          rejectionReason: reason?.trim() || 'Payment evidence could not be verified.',
          reviewedAt: now,
        })
        .where(eq(subscriptionPayments.id, paymentId))
        .returning();

      await this.logAdminActivity({
        action: 'PAYMENT_REJECTED',
        entityType: 'SUBSCRIPTION_PAYMENT',
        entityId: paymentId,
        previousValue: 'status=pending',
        newValue: `status=rejected (${updated.rejectionReason})`,
        performedBy,
        details: `Rejected payment ${paymentId} for '${updated.companyName}' (${updated.companyCode}). Reason: ${updated.rejectionReason}`,
      });

      return mapSubscriptionPayment(updated);
    } catch (err) {
      wrapDbError('adminRejectPayment', err);
    }
  },

  async getAdminReferrers() {
    try {
      await ensureLegacyDataMigrated();
      const [refRows, compRows, commRows] = await Promise.all([
        db.select().from(referrers).orderBy(desc(referrers.createdAt)),
        db.select().from(companies),
        db.select().from(referralCommissions),
      ]);

      return refRows.map((r) => {
        const ref = mapReferrer(r);
        const referred = compRows.filter((c) => c.referredByReferrerId === ref.id);
        const comms = commRows.filter((c) => c.referrerId === ref.id);
        const totalEarned = comms.reduce((s, c) => s + Number(c.commissionAmountNgn || 0), 0);
        const totalPaid = comms
          .filter((c) => c.status === 'paid')
          .reduce((s, c) => s + Number(c.amountPaidNgn ?? c.commissionAmountNgn ?? 0), 0);
        return {
          ...ref,
          referredCompaniesCount: referred.length,
          referredCompanies: referred.map((c) => ({ id: c.id, name: c.name, code: c.code, createdAt: c.createdAt })),
          totalCommissionEarnedNgn: totalEarned,
          totalCommissionPaidNgn: totalPaid,
          totalCommissionUnpaidNgn: Math.max(0, totalEarned - totalPaid),
        };
      });
    } catch (err) {
      wrapDbError('getAdminReferrers', err);
    }
  },

  async adminApproveReferrer(referrerId: string): Promise<Referrer> {
    try {
      await ensureLegacyDataMigrated();
      return await db.transaction(async (tx) => {
        const rows = await tx.select().from(referrers).where(eq(referrers.id, referrerId)).limit(1);
        const current = rows[0];
        if (!current) throw new ValidationError('Referrer application not found.', 404);

        const baseSlug = current.stoqwiseUsername.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 6) || 'REF';
        let referralCode = current.referralCode || `SW-${baseSlug}-${crypto.randomInt(100, 999)}`;

        const existingCodes = new Set(
          (await tx.select({ referralCode: referrers.referralCode }).from(referrers))
            .map((r) => r.referralCode?.toUpperCase())
            .filter(Boolean) as string[]
        );
        while (existingCodes.has(referralCode.toUpperCase()) && !current.referralCode) {
          referralCode = `SW-${baseSlug}-${crypto.randomInt(1000, 9999)}`;
        }

        const now = new Date().toISOString();
        const [updated] = await tx
          .update(referrers)
          .set({
            status: 'approved',
            referralCode: referralCode.toUpperCase(),
            rejectionReason: null,
            reviewedAt: now,
          })
          .where(eq(referrers.id, referrerId))
          .returning();

        await tx.insert(adminActivityLogs).values({
          id: `admlog_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
          action: 'REFERRAL_APPROVED',
          entityType: 'REFERRER',
          entityId: updated.id,
          previousValue: `status=${current.status}`,
          newValue: `status=approved, code=${updated.referralCode}`,
          performedBy: 'Platform Owner',
          details: `Approved referral partner '${updated.fullLegalName}' (@${updated.stoqwiseUsername}) with referral code ${updated.referralCode}.`,
          timestamp: now,
        });

        return mapReferrer(updated);
      });
    } catch (err) {
      wrapDbError('adminApproveReferrer', err);
    }
  },

  async adminRejectReferrer(referrerId: string, reason?: string): Promise<Referrer> {
    try {
      await ensureLegacyDataMigrated();
      const now = new Date().toISOString();
      const [updated] = await db
        .update(referrers)
        .set({
          status: 'rejected',
          rejectionReason: reason?.trim() || 'Application declined by administrator.',
          reviewedAt: now,
        })
        .where(eq(referrers.id, referrerId))
        .returning();

      if (!updated) throw new ValidationError('Referrer application not found.', 404);

      await this.logAdminActivity({
        action: 'REFERRAL_REJECTED',
        entityType: 'REFERRER',
        entityId: updated.id,
        previousValue: 'status=pending',
        newValue: `status=rejected (${updated.rejectionReason})`,
        performedBy: 'Platform Owner',
        details: `Rejected referral application for '${updated.fullLegalName}' (@${updated.stoqwiseUsername}). Reason: ${updated.rejectionReason}`,
      });

      return mapReferrer(updated);
    } catch (err) {
      wrapDbError('adminRejectReferrer', err);
    }
  },

  async getAdminCommissions(filters?: {
    status?: string;
    referrerQuery?: string;
    companyQuery?: string;
    dateFrom?: string;
    dateTo?: string;
  }) {
    try {
      await ensureLegacyDataMigrated();
      const rows = await db
        .select()
        .from(referralCommissions)
        .orderBy(desc(referralCommissions.earnedAt));
      const all = rows.map(mapReferralCommission);

      const refQ = (filters?.referrerQuery || '').trim().toLowerCase();
      const compQ = (filters?.companyQuery || '').trim().toLowerCase();
      const fromStr = filters?.dateFrom?.trim() || '';
      const toStr = filters?.dateTo?.trim() || '';

      const filtered = all.filter((c) => {
        if (filters?.status && filters.status !== 'all' && c.status !== filters.status) return false;
        if (
          refQ &&
          !c.referrerLegalName.toLowerCase().includes(refQ) &&
          !c.referrerUsername.toLowerCase().includes(refQ) &&
          !c.referrerPhone.toLowerCase().includes(refQ)
        ) {
          return false;
        }
        if (
          compQ &&
          !c.referredCompanyName.toLowerCase().includes(compQ) &&
          !c.referredCompanyCode.toLowerCase().includes(compQ)
        ) {
          return false;
        }
        if (fromStr && c.earnedAt.slice(0, 10) < fromStr) return false;
        if (toStr && c.earnedAt.slice(0, 10) > toStr) return false;
        return true;
      });

      const totalEarnedNgn = filtered.reduce((s, c) => s + c.commissionAmountNgn, 0);
      const totalPaidNgn = filtered
        .filter((c) => c.status === 'paid')
        .reduce((s, c) => s + (c.amountPaidNgn ?? c.commissionAmountNgn), 0);
      const totalUnpaidNgn = filtered
        .filter((c) => c.status === 'not_paid')
        .reduce((s, c) => s + c.commissionAmountNgn, 0);

      return {
        commissions: filtered,
        totals: {
          totalCount: filtered.length,
          paidCount: filtered.filter((c) => c.status === 'paid').length,
          unpaidCount: filtered.filter((c) => c.status === 'not_paid').length,
          totalEarnedNgn,
          totalPaidNgn,
          totalUnpaidNgn,
        },
      };
    } catch (err) {
      wrapDbError('getAdminCommissions', err);
    }
  },

  async adminUpdateCommissionStatus(params: {
    commissionId: string;
    status: 'paid' | 'not_paid';
    payoutDate?: string;
    amountPaidNgn?: number;
    paymentReference?: string;
  }): Promise<ReferralCommission> {
    try {
      await ensureLegacyDataMigrated();
      const rows = await db
        .select()
        .from(referralCommissions)
        .where(eq(referralCommissions.id, params.commissionId))
        .limit(1);
      const current = rows[0];
      if (!current) throw new ValidationError('Commission record not found.', 404);

      const now = new Date().toISOString();
      const isPaid = params.status === 'paid';
      const [updated] = await db
        .update(referralCommissions)
        .set({
          status: params.status,
          payoutDate: isPaid ? params.payoutDate?.trim() || now : null,
          amountPaidNgn: isPaid
            ? params.amountPaidNgn !== undefined && !isNaN(Number(params.amountPaidNgn))
              ? Number(params.amountPaidNgn)
              : current.commissionAmountNgn
            : null,
          paymentReference: isPaid ? params.paymentReference?.trim() || null : null,
          updatedAt: now,
        })
        .where(eq(referralCommissions.id, params.commissionId))
        .returning();

      await this.logAdminActivity({
        action: isPaid ? 'COMMISSION_MARKED_PAID' : 'COMMISSION_MARKED_UNPAID',
        entityType: 'REFERRAL_COMMISSION',
        entityId: updated.id,
        previousValue: `status=${current.status}`,
        newValue: isPaid
          ? `status=paid (NGN ${(updated.amountPaidNgn ?? updated.commissionAmountNgn).toLocaleString()})`
          : 'status=not_paid',
        performedBy: 'Platform Owner',
        details: isPaid
          ? `Marked commission ${updated.id} (NGN ${(updated.amountPaidNgn ?? updated.commissionAmountNgn).toLocaleString()}) as PAID to @${updated.referrerUsername} (${updated.referrerBankName} ${updated.referrerBankAccountNumber}). Ref: ${updated.paymentReference || 'N/A'}`
          : `Reverted commission ${updated.id} for @${updated.referrerUsername} back to NOT PAID.`,
      });

      return mapReferralCommission(updated);
    } catch (err) {
      wrapDbError('adminUpdateCommissionStatus', err);
    }
  },

  async adminUpdatePaymentSettings(params: {
    paymentBankName: string;
    paymentAccountName: string;
    paymentAccountNumber: string;
    performedBy?: string;
  }): Promise<PaymentReceivingDetails> {
    try {
      await ensureLegacyDataMigrated();
      if (!params.paymentBankName?.trim() || !params.paymentAccountName?.trim() || !params.paymentAccountNumber?.trim()) {
        throw new ValidationError('Bank name, account name, and account number are all required.');
      }

      const prev = await this.getPlatformSettings();
      const now = new Date().toISOString();
      const [updated] = await db
        .update(platformSettings)
        .set({
          paymentBankName: params.paymentBankName.trim(),
          paymentAccountName: params.paymentAccountName.trim(),
          paymentAccountNumber: params.paymentAccountNumber.trim(),
          updatedAt: now,
        })
        .where(eq(platformSettings.id, 'default'))
        .returning();

      await this.logAdminActivity({
        action: 'PAYMENT_ACCOUNT_UPDATED',
        entityType: 'PLATFORM_SETTINGS',
        entityId: 'default',
        previousValue: `${prev.paymentBankName} / ${prev.paymentAccountName} / ${prev.paymentAccountNumber}`,
        newValue: `${updated.paymentBankName} / ${updated.paymentAccountName} / ${updated.paymentAccountNumber}`,
        performedBy: params.performedBy || 'Platform Owner',
        details: `Updated STOQWISE receiving bank from '${prev.paymentBankName} / ${prev.paymentAccountName} / ${prev.paymentAccountNumber}' to '${updated.paymentBankName} / ${updated.paymentAccountName} / ${updated.paymentAccountNumber}'.`,
      });

      return {
        bankName: updated.paymentBankName,
        accountName: updated.paymentAccountName,
        accountNumber: updated.paymentAccountNumber,
        proPriceNgn: updated.proPriceNgn,
        annualPriceNgn: updated.annualPriceNgn,
        businessPriceNgn: updated.businessPriceNgn ?? 15000,
        businessAnnualPriceNgn: updated.businessAnnualPriceNgn ?? 150000,
        trialDays: updated.trialDays,
        commissionPercentage: Number(updated.commissionPercentage),
      };
    } catch (err) {
      wrapDbError('adminUpdatePaymentSettings', err);
    }
  },

  async adminUpdateCommissionPercentage(
    commissionPercentage: number,
    performedBy = 'Platform Owner'
  ): Promise<{ commissionPercentage: number }> {
    try {
      await ensureLegacyDataMigrated();
      const pct = Number(commissionPercentage);
      if (isNaN(pct) || pct < 0 || pct > 100) {
        throw new ValidationError('Commission percentage must be between 0 and 100.');
      }

      const prev = await this.getPlatformSettings();
      const now = new Date().toISOString();
      const [updated] = await db
        .update(platformSettings)
        .set({
          commissionPercentage: pct,
          updatedAt: now,
        })
        .where(eq(platformSettings.id, 'default'))
        .returning();

      await this.logAdminActivity({
        action: 'COMMISSION_PERCENTAGE_UPDATED',
        entityType: 'PLATFORM_SETTINGS',
        entityId: 'default',
        previousValue: `${prev.commissionPercentage}%`,
        newValue: `${pct}%`,
        performedBy,
        details: `Updated referral commission rate from ${prev.commissionPercentage}% to ${pct}% (applies to future approved payments only).`,
      });

      return { commissionPercentage: Number(updated.commissionPercentage) };
    } catch (err) {
      wrapDbError('adminUpdateCommissionPercentage', err);
    }
  },

  async getAdminPricing(): Promise<{
    monthlyPriceNgn: number;
    annualPriceNgn: number;
    businessPriceNgn: number;
    businessAnnualPriceNgn: number;
    trialDays: number;
    history: PricingHistoryRecord[];
  }> {
    try {
      await ensureLegacyDataMigrated();
      const [settings, historyRows] = await Promise.all([
        this.getPlatformSettings(),
        db.select().from(pricingHistory).orderBy(desc(pricingHistory.createdAt)).limit(50),
      ]);
      return {
        monthlyPriceNgn: settings.proPriceNgn,
        annualPriceNgn: settings.annualPriceNgn,
        businessPriceNgn: settings.businessPriceNgn ?? 15000,
        businessAnnualPriceNgn: settings.businessAnnualPriceNgn ?? 150000,
        trialDays: settings.trialDays,
        history: historyRows.map(mapPricingHistory),
      };
    } catch (err) {
      wrapDbError('getAdminPricing', err);
    }
  },

  async adminUpdatePricing(params: {
    monthlyPriceNgn: number;
    annualPriceNgn: number;
    businessPriceNgn?: number;
    businessAnnualPriceNgn?: number;
    applyMode: PricingApplyMode;
    confirmed: boolean;
    notes?: string;
    performedBy?: string;
  }): Promise<{
    monthlyPriceNgn: number;
    annualPriceNgn: number;
    businessPriceNgn: number;
    businessAnnualPriceNgn: number;
    applyMode: PricingApplyMode;
    affectedCompaniesCount: number;
    historyEntry: PricingHistoryRecord;
  }> {
    try {
      await ensureLegacyDataMigrated();
      if (!params.confirmed) {
        throw new ValidationError('Explicit confirmation is required before saving subscription pricing changes.');
      }
      const monthly = Math.round(Number(params.monthlyPriceNgn));
      const annual = Math.round(Number(params.annualPriceNgn));
      if (!Number.isFinite(monthly) || monthly < 100 || !Number.isFinite(annual) || annual < 100) {
        throw new ValidationError('Monthly and Annual prices must both be valid positive amounts (at least ₦100).');
      }
      if (params.applyMode !== 'new_only' && params.applyMode !== 'next_renewal') {
        throw new ValidationError('Apply mode must be either new_only or next_renewal.');
      }

      const performer = params.performedBy || 'Platform Owner';

      return await db.transaction(async (tx) => {
        const settingsRows = await tx.select().from(platformSettings).where(eq(platformSettings.id, 'default')).limit(1);
        const prev = settingsRows[0];
        if (!prev) throw new ValidationError('Platform settings not initialized.', 500);

        const prevMonthly = prev.proPriceNgn;
        const prevAnnual = prev.annualPriceNgn;
        const now = new Date().toISOString();

        const allComps = await tx.select().from(companies);
        let affectedCount = 0;

        if (params.applyMode === 'new_only') {
          // Lock previous renewal prices for existing companies without a lock yet
          for (const c of allComps) {
            if (c.lockedMonthlyPriceNgn === null || c.lockedAnnualPriceNgn === null) {
              await tx
                .update(companies)
                .set({
                  lockedMonthlyPriceNgn: c.lockedMonthlyPriceNgn ?? prevMonthly,
                  lockedAnnualPriceNgn: c.lockedAnnualPriceNgn ?? prevAnnual,
                })
                .where(eq(companies.id, c.id));
              affectedCount++;
            }
          }
        } else {
          // Apply new price to existing customers at next renewal without altering active paid period
          const updatedComps = await tx
            .update(companies)
            .set({
              lockedMonthlyPriceNgn: null,
              lockedAnnualPriceNgn: null,
            })
            .returning({ id: companies.id });
          affectedCount = updatedComps.length;
        }

        const nextBizMonthly =
          params.businessPriceNgn !== undefined && Number.isFinite(Number(params.businessPriceNgn)) && Number(params.businessPriceNgn) >= 100
            ? Math.round(Number(params.businessPriceNgn))
            : (prev.businessPriceNgn ?? 15000);
        const nextBizAnnual =
          params.businessAnnualPriceNgn !== undefined && Number.isFinite(Number(params.businessAnnualPriceNgn)) && Number(params.businessAnnualPriceNgn) >= 100
            ? Math.round(Number(params.businessAnnualPriceNgn))
            : (prev.businessAnnualPriceNgn ?? 150000);

        await tx
          .update(platformSettings)
          .set({
            proPriceNgn: monthly,
            annualPriceNgn: annual,
            businessPriceNgn: nextBizMonthly,
            businessAnnualPriceNgn: nextBizAnnual,
            updatedAt: now,
          })
          .where(eq(platformSettings.id, 'default'));

        const [histRow] = await tx
          .insert(pricingHistory)
          .values({
            id: `prh_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
            previousMonthlyPriceNgn: prevMonthly,
            newMonthlyPriceNgn: monthly,
            previousAnnualPriceNgn: prevAnnual,
            newAnnualPriceNgn: annual,
            applyMode: params.applyMode,
            changedBy: performer,
            notes: params.notes?.trim() || null,
            createdAt: now,
          })
          .returning();

        await tx.insert(adminActivityLogs).values({
          id: `admlog_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
          action: 'PRICING_UPDATED',
          entityType: 'PLATFORM_SETTINGS',
          entityId: 'default',
          previousValue: `Monthly=NGN ${prevMonthly.toLocaleString()}, Annual=NGN ${prevAnnual.toLocaleString()}`,
          newValue: `Monthly=NGN ${monthly.toLocaleString()}, Annual=NGN ${annual.toLocaleString()} (mode=${params.applyMode})`,
          performedBy: performer,
          details: `Updated STOQWISE Pro pricing: Monthly NGN ${prevMonthly.toLocaleString()} → NGN ${monthly.toLocaleString()}, Annual NGN ${prevAnnual.toLocaleString()} → NGN ${annual.toLocaleString()}. Policy: ${params.applyMode === 'new_only' ? 'Apply to new subscriptions only' : 'Apply to existing customers at next renewal'}.`,
          timestamp: now,
        });

        return {
          monthlyPriceNgn: monthly,
          annualPriceNgn: annual,
          businessPriceNgn: nextBizMonthly,
          businessAnnualPriceNgn: nextBizAnnual,
          applyMode: params.applyMode,
          affectedCompaniesCount: affectedCount,
          historyEntry: mapPricingHistory(histRow),
        };
      });
    } catch (err) {
      wrapDbError('adminUpdatePricing', err);
    }
  },

  async adminUpdateTrialSettings(params: {
    trialDays: number;
    applyScope: TrialApplyScope;
    performedBy?: string;
  }): Promise<{
    trialDays: number;
    applyScope: TrialApplyScope;
    updatedExistingTrialsCount: number;
  }> {
    try {
      await ensureLegacyDataMigrated();
      const days = Math.round(Number(params.trialDays));
      if (!Number.isFinite(days) || days < 1 || days > 3650) {
        throw new ValidationError('Free-trial duration must be a valid positive number of days (1–3650).');
      }
      if (params.applyScope !== 'new_only' && params.applyScope !== 'existing_trial') {
        throw new ValidationError('Trial application scope must be either new_only or existing_trial.');
      }

      const performer = params.performedBy || 'Platform Owner';

      return await db.transaction(async (tx) => {
        const settingsRows = await tx.select().from(platformSettings).where(eq(platformSettings.id, 'default')).limit(1);
        const prev = settingsRows[0];
        if (!prev) throw new ValidationError('Platform settings not initialized.', 500);

        const prevTrialDays = prev.trialDays;
        const now = new Date().toISOString();

        await tx
          .update(platformSettings)
          .set({
            trialDays: days,
            updatedAt: now,
          })
          .where(eq(platformSettings.id, 'default'));

        let updatedExistingCount = 0;
        if (params.applyScope === 'existing_trial') {
          const allComps = await tx.select().from(companies);
          for (const row of allComps) {
            const sub = computeSubscriptionInfo(mapCompany(row), { ...prev, trialDays: prevTrialDays });
            if (sub.effectiveStatus === 'trial') {
              const startIso = row.trialStartsAt || row.createdAt || now;
              const newTrialEnd = addDaysIso(startIso, days);
              await tx
                .update(companies)
                .set({
                  trialStartsAt: startIso,
                  trialEndsAt: newTrialEnd,
                })
                .where(eq(companies.id, row.id));
              updatedExistingCount++;
            }
          }
        }

        await tx.insert(adminActivityLogs).values({
          id: `admlog_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
          action: 'TRIAL_DURATION_UPDATED',
          entityType: 'PLATFORM_SETTINGS',
          entityId: 'default',
          previousValue: `${prevTrialDays} days`,
          newValue: `${days} days (scope=${params.applyScope}, updatedTrials=${updatedExistingCount})`,
          performedBy: performer,
          details: `Changed default free-trial duration from ${prevTrialDays} days to ${days} days (${params.applyScope === 'new_only' ? 'New registrations only' : `Applied to ${updatedExistingCount} existing trial company/companies`}).`,
          timestamp: now,
        });

        return {
          trialDays: days,
          applyScope: params.applyScope,
          updatedExistingTrialsCount: updatedExistingCount,
        };
      });
    } catch (err) {
      wrapDbError('adminUpdateTrialSettings', err);
    }
  },

  async adminManageCompanyTrial(params: {
    companyId: string;
    action: 'extend_days' | 'set_custom_expiry';
    extendDays?: number;
    customExpiryDate?: string;
    performedBy?: string;
  }): Promise<Company> {
    try {
      await ensureLegacyDataMigrated();
      const rows = await db.select().from(companies).where(eq(companies.id, params.companyId)).limit(1);
      const current = rows[0];
      if (!current) throw new ValidationError('Company not found.', 404);

      const now = new Date().toISOString();
      const nowMs = Date.now();
      const startAt = current.trialStartsAt || current.createdAt || now;
      let newTrialEnd: string;

      if (params.action === 'extend_days') {
        const days = Math.round(Number(params.extendDays || 0));
        if (!Number.isFinite(days) || days < 1 || days > 3650) {
          throw new ValidationError('Extension days must be between 1 and 3650.');
        }
        const currentEndMs = current.trialEndsAt ? new Date(current.trialEndsAt).getTime() : 0;
        const baseIso = currentEndMs > nowMs ? current.trialEndsAt! : now;
        newTrialEnd = addDaysIso(baseIso, days);
      } else {
        const parsed = params.customExpiryDate ? new Date(params.customExpiryDate) : null;
        if (!parsed || isNaN(parsed.getTime())) {
          throw new ValidationError('A valid custom trial expiry date is required.');
        }
        // If user passes YYYY-MM-DD, extend to end of that day UTC
        if (/^\d{4}-\d{2}-\d{2}$/.test(String(params.customExpiryDate).trim())) {
          parsed.setUTCHours(23, 59, 59, 999);
        }
        newTrialEnd = parsed.toISOString();
      }

      const performer = params.performedBy || 'Platform Owner';
      const prevExpiry = current.trialEndsAt || 'none';
      const hasActivePaid = current.subscriptionEndsAt && new Date(current.subscriptionEndsAt).getTime() > nowMs;

      const [updated] = await db
        .update(companies)
        .set({
          trialStartsAt: startAt,
          trialEndsAt: newTrialEnd,
          subscriptionStatus: hasActivePaid
            ? current.subscriptionStatus
            : new Date(newTrialEnd).getTime() > nowMs
            ? 'trial'
            : 'expired',
          subscriptionPlanType: hasActivePaid ? current.subscriptionPlanType : 'trial',
        })
        .where(eq(companies.id, current.id))
        .returning();

      await this.logAdminActivity({
        action: 'COMPANY_TRIAL_UPDATED',
        entityType: 'COMPANY',
        entityId: updated.id,
        previousValue: `trialEndsAt=${prevExpiry}`,
        newValue: `trialEndsAt=${newTrialEnd}`,
        performedBy: performer,
        details: `Updated free trial expiry for '${updated.name}' (${updated.code}) to ${newTrialEnd}.`,
      });

      await this.createAuditLog({
        companyId: updated.id,
        userId: 'platform_owner',
        userName: 'STOQWISE Admin',
        action: 'COMPANY_TRIAL_UPDATED',
        entityType: 'COMPANY',
        entityId: updated.id,
        previousValue: prevExpiry,
        newValue: newTrialEnd,
        details: `Trial expiry adjusted by platform owner to ${newTrialEnd}.`,
      });

      return mapCompany(updated);
    } catch (err) {
      wrapDbError('adminManageCompanyTrial', err);
    }
  },

  async getAdminCompanyDetail(companyId: string) {
    try {
      await ensureLegacyDataMigrated();
      const [compRow, compUsers, compBranches, compConsignments, compCollections, compPayments, compAuditLogs, settings] =
        await Promise.all([
          db.select().from(companies).where(eq(companies.id, companyId)).limit(1),
          db.select().from(users).where(eq(users.companyId, companyId)).orderBy(asc(users.createdAt)),
          db.select().from(branches).where(eq(branches.companyId, companyId)).orderBy(asc(branches.createdAt)),
          db.select({
            id: consignments.id,
            parcelCount: consignments.parcelCount,
            collectedCount: consignments.collectedCount,
            remainingCount: consignments.remainingCount,
            createdAt: consignments.createdAt,
            updatedAt: consignments.updatedAt,
          }).from(consignments).where(eq(consignments.companyId, companyId)),
          db.select({
            id: collections.id,
            timestamp: collections.timestamp,
          }).from(collections).where(eq(collections.companyId, companyId)),
          db.select().from(subscriptionPayments).where(eq(subscriptionPayments.companyId, companyId)).orderBy(desc(subscriptionPayments.createdAt)),
          db.select().from(auditLogs).where(eq(auditLogs.companyId, companyId)).orderBy(desc(auditLogs.timestamp)).limit(30),
          this.getPlatformSettings(),
        ]);

      if (!compRow[0]) throw new ValidationError('Company not found.', 404);
      const company = mapCompany(compRow[0]);
      const subscription = computeSubscriptionInfo(company, settings);

      let lastActivityAt = company.createdAt;
      const bump = (ts?: string | null) => {
        if (ts && ts > lastActivityAt) lastActivityAt = ts;
      };
      for (const u of compUsers) bump(u.lastLoginAt || u.createdAt);
      for (const c of compConsignments) bump(c.updatedAt || c.createdAt);
      for (const col of compCollections) bump(col.timestamp);

      return {
        company,
        subscription,
        users: compUsers.map((u) => stripPassword(mapUserWithAuth(u))),
        branches: compBranches.map(mapBranch),
        payments: compPayments.map(mapSubscriptionPayment),
        recentAuditLogs: compAuditLogs.map(mapAuditLog),
        stats: {
          consignmentsCount: compConsignments.length,
          parcelsReceived: compConsignments.reduce((s, c) => s + Number(c.parcelCount || 0), 0),
          parcelsCollected: compConsignments.reduce((s, c) => s + Number(c.collectedCount || 0), 0),
          pendingCollections: compConsignments.reduce((s, c) => s + Math.max(0, Number(c.remainingCount || 0)), 0),
          registeredUsersCount: compUsers.length,
          branchesCount: compBranches.length,
          lastActivityAt,
        },
      };
    } catch (err) {
      wrapDbError('getAdminCompanyDetail', err);
    }
  },

  async adminUpdateCompanySubscription(params: {
    companyId: string;
    subscriptionStatus: SubscriptionStatus;
    subscriptionPlanType?: 'trial' | BillingCycle;
    subscriptionTier?: SubscriptionTier;
    subscriptionEndsAt?: string;
    extendDays?: number;
    performedBy?: string;
  }): Promise<Company> {
    try {
      await ensureLegacyDataMigrated();
      const rows = await db.select().from(companies).where(eq(companies.id, params.companyId)).limit(1);
      const current = rows[0];
      if (!current) throw new ValidationError('Company not found.', 404);

      const now = new Date().toISOString();
      const nowMs = Date.now();
      const performer = params.performedBy || 'Platform Owner';
      const prevSummary = `status=${current.subscriptionStatus}, tier=${current.subscriptionTier || 'pro'}, plan=${current.subscriptionPlanType || 'trial'}, endsAt=${current.subscriptionEndsAt || current.trialEndsAt || 'none'}`;

      const updateSet: Record<string, any> = {};
      if (params.subscriptionTier === 'business' || params.subscriptionTier === 'pro') {
        updateSet.subscriptionTier = params.subscriptionTier;
      }

      if (params.subscriptionStatus === 'suspended') {
        updateSet.isSuspended = true;
        updateSet.suspendedAt = current.suspendedAt || now;
        updateSet.suspendedReason = current.suspendedReason || 'Suspended via Subscription Manager';
      } else if (params.subscriptionStatus === 'expired') {
        updateSet.isSuspended = false;
        updateSet.suspendedAt = null;
        updateSet.suspendedReason = null;
        updateSet.subscriptionStatus = 'expired';
        updateSet.subscriptionEndsAt = new Date(nowMs - 1000).toISOString();
        const trialEndMs = current.trialEndsAt ? new Date(current.trialEndsAt).getTime() : 0;
        if (trialEndMs > nowMs) {
          updateSet.trialEndsAt = new Date(nowMs - 1000).toISOString();
        }
      } else if (params.subscriptionStatus === 'trial') {
        const settings = await this.getPlatformSettings();
        const days = Math.max(1, Math.round(Number(params.extendDays || settings.trialDays || 14)));
        const trialEnd = params.subscriptionEndsAt
          ? new Date(params.subscriptionEndsAt).toISOString()
          : addDaysIso(now, days);
        updateSet.isSuspended = false;
        updateSet.suspendedAt = null;
        updateSet.suspendedReason = null;
        updateSet.subscriptionStatus = 'trial';
        updateSet.subscriptionPlanType = 'trial';
        updateSet.trialStartsAt = current.trialStartsAt || now;
        updateSet.trialEndsAt = trialEnd;
        updateSet.subscriptionEndsAt = null;
      } else {
        // active paid subscription
        const planType: BillingCycle = params.subscriptionPlanType === 'annual' ? 'annual' : 'monthly';
        const defaultDays = planType === 'annual' ? 365 : 30;
        let nextEndIso: string;
        if (params.subscriptionEndsAt) {
          const d = new Date(params.subscriptionEndsAt);
          if (isNaN(d.getTime())) throw new ValidationError('Invalid subscription expiry date.');
          if (/^\d{4}-\d{2}-\d{2}$/.test(params.subscriptionEndsAt.trim())) {
            d.setUTCHours(23, 59, 59, 999);
          }
          nextEndIso = d.toISOString();
        } else {
          const days = Math.max(1, Math.round(Number(params.extendDays || defaultDays)));
          const existingEndMs = current.subscriptionEndsAt ? new Date(current.subscriptionEndsAt).getTime() : 0;
          const base = existingEndMs > nowMs ? current.subscriptionEndsAt! : now;
          nextEndIso = addDaysIso(base, days);
        }
        updateSet.isSuspended = false;
        updateSet.suspendedAt = null;
        updateSet.suspendedReason = null;
        updateSet.subscriptionStatus = 'active';
        updateSet.subscriptionPlanType = planType;
        updateSet.subscriptionStartsAt = current.subscriptionStartsAt || now;
        updateSet.subscriptionEndsAt = nextEndIso;
      }

      const [updated] = await db
        .update(companies)
        .set(updateSet)
        .where(eq(companies.id, current.id))
        .returning();

      const newSummary = `status=${updated.isSuspended ? 'suspended' : updated.subscriptionStatus}, plan=${updated.subscriptionPlanType || 'trial'}, endsAt=${updated.subscriptionEndsAt || updated.trialEndsAt || 'none'}`;

      await this.logAdminActivity({
        action: 'SUBSCRIPTION_STATUS_UPDATED',
        entityType: 'COMPANY',
        entityId: updated.id,
        previousValue: prevSummary,
        newValue: newSummary,
        performedBy: performer,
        details: `Updated subscription status for '${updated.name}' (${updated.code}) from [${prevSummary}] to [${newSummary}].`,
      });

      return mapCompany(updated);
    } catch (err) {
      wrapDbError('adminUpdateCompanySubscription', err);
    }
  },

  async adminSetCompanyAiScanner(
    companyId: string,
    enabled: boolean,
    performedBy = 'Platform Owner'
  ): Promise<Company> {
    try {
      await ensureLegacyDataMigrated();
      const prevRows = await db.select().from(companies).where(eq(companies.id, companyId)).limit(1);
      if (!prevRows[0]) throw new ValidationError('Company not found.', 404);

      const [updated] = await db
        .update(companies)
        .set({ aiScannerEnabled: !!enabled })
        .where(eq(companies.id, companyId))
        .returning();

      await this.logAdminActivity({
        action: enabled ? 'COMPANY_AI_SCANNER_ENABLED' : 'COMPANY_AI_SCANNER_DISABLED',
        entityType: 'COMPANY',
        entityId: updated.id,
        previousValue: String(prevRows[0].aiScannerEnabled ?? true),
        newValue: String(!!enabled),
        performedBy,
        details: `${enabled ? 'Enabled' : 'Disabled'} AI Waybill Scanner for '${updated.name}' (${updated.code}).`,
      });

      return mapCompany(updated);
    } catch (err) {
      wrapDbError('adminSetCompanyAiScanner', err);
    }
  },

  async adminRecordManualPayment(params: {
    companyId: string;
    planTier?: SubscriptionTier;
    billingCycle: BillingCycle;
    amountNgn?: number;
    paymentReference?: string;
    notes?: string;
    paymentDate?: string;
    performedBy?: string;
  }): Promise<{
    payment: SubscriptionPayment;
    company: Company;
    commission: ReferralCommission | null;
  }> {
    try {
      await ensureLegacyDataMigrated();
      const planTier: SubscriptionTier = normalizeSubscriptionTier(params.planTier);
      const planDef = STOQWISE_PLAN_CONFIG[planTier];
      const billingCycle: BillingCycle = params.billingCycle === 'annual' ? 'annual' : 'monthly';
      const durationDays = billingCycle === 'annual' ? 365 : 30;
      const performer = params.performedBy || 'Platform Owner';

      return await db.transaction(async (tx) => {
        const compRows = await tx.select().from(companies).where(eq(companies.id, params.companyId)).limit(1);
        const companyRow = compRows[0];
        if (!companyRow) throw new ValidationError('Company not found.', 404);

        const settingsRows = await tx.select().from(platformSettings).where(eq(platformSettings.id, 'default')).limit(1);
        const settings = settingsRows[0];
        const defaultAmt =
          planTier === 'business'
            ? billingCycle === 'annual'
              ? (settings?.businessAnnualPriceNgn ?? 150000)
              : (settings?.businessPriceNgn ?? 15000)
            : billingCycle === 'annual'
            ? (companyRow.lockedAnnualPriceNgn ?? settings?.annualPriceNgn ?? 100000)
            : (companyRow.lockedMonthlyPriceNgn ?? settings?.proPriceNgn ?? 10000);
        const finalAmt =
          params.amountNgn !== undefined && Number(params.amountNgn) >= 0 && !isNaN(Number(params.amountNgn))
            ? Math.round(Number(params.amountNgn))
            : defaultAmt;

        const now = new Date().toISOString();
        const paymentTimestamp =
          params.paymentDate && !isNaN(new Date(params.paymentDate).getTime())
            ? new Date(params.paymentDate).toISOString()
            : now;
        const nowMs = Date.now();
        const existingEndMs = companyRow.subscriptionEndsAt ? new Date(companyRow.subscriptionEndsAt).getTime() : 0;
        const startAt = existingEndMs > nowMs ? companyRow.subscriptionEndsAt! : now;
        const endAt = addDaysIso(startAt, durationDays);
        const planName = `${planDef.label} (${billingCycle === 'annual' ? 'Annual' : 'Monthly'})`;

        const paymentId = `pay_man_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
        const [savedPayment] = await tx
          .insert(subscriptionPayments)
          .values({
            id: paymentId,
            companyId: companyRow.id,
            companyName: companyRow.name,
            companyCode: companyRow.code,
            planName,
            planTier,
            billingCycle,
            durationDays,
            recordedManually: true,
            amountNgn: finalAmt,
            submittedByUserId: 'platform_owner',
            submittedByName: performer,
            bankNameUsed: settings?.paymentBankName || 'Manual Entry',
            accountNameUsed: settings?.paymentAccountName || 'STOQWISE Owner',
            accountNumberUsed: settings?.paymentAccountNumber || 'Manual',
            transferReference: params.paymentReference?.trim() || `MANUAL-${Date.now().toString().slice(-6)}`,
            evidenceImage: 'manual-admin-entry',
            notes: params.notes?.trim() || 'Recorded manually by platform owner.',
            status: 'approved',
            subscriptionStartAt: startAt,
            subscriptionEndAt: endAt,
            referredByReferrerId: companyRow.referredByReferrerId ?? null,
            referredByUsername: companyRow.referredByUsername ?? null,
            referredByCode: companyRow.referredByCode ?? null,
            reviewedAt: now,
            createdAt: paymentTimestamp,
          })
          .returning();

        const [updatedCompany] = await tx
          .update(companies)
          .set({
            subscriptionStatus: 'active',
            subscriptionPlanType: billingCycle,
            subscriptionTier: planTier,
            subscriptionStartsAt:
              companyRow.subscriptionStartsAt && existingEndMs > nowMs ? companyRow.subscriptionStartsAt : startAt,
            subscriptionEndsAt: endAt,
          })
          .where(eq(companies.id, companyRow.id))
          .returning();

        let createdCommission: ReferralCommission | null = null;
        if (companyRow.referredByReferrerId && finalAmt > 0) {
          const refRows = await tx
            .select()
            .from(referrers)
            .where(and(eq(referrers.id, companyRow.referredByReferrerId), eq(referrers.status, 'approved')))
            .limit(1);
          const referrer = refRows[0];
          if (referrer) {
            const pct = Number(settings?.commissionPercentage ?? 30);
            const commAmt = Math.round((finalAmt * pct) / 100);
            const [savedComm] = await tx
              .insert(referralCommissions)
              .values({
                id: `comm_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
                referrerId: referrer.id,
                referrerLegalName: referrer.fullLegalName,
                referrerUsername: referrer.stoqwiseUsername,
                referrerPhone: referrer.phoneNumber,
                referrerBankName: referrer.bankName,
                referrerBankAccountName: referrer.bankAccountName,
                referrerBankAccountNumber: referrer.bankAccountNumber,
                referredCompanyId: companyRow.id,
                referredCompanyName: companyRow.name,
                referredCompanyCode: companyRow.code,
                paymentTransactionId: paymentId,
                paymentAmountNgn: finalAmt,
                paymentDate: paymentTimestamp,
                commissionPercentage: pct,
                commissionAmountNgn: commAmt,
                status: 'not_paid',
                earnedAt: now,
                updatedAt: now,
              })
              .onConflictDoNothing({ target: referralCommissions.paymentTransactionId })
              .returning();
            if (savedComm) createdCommission = mapReferralCommission(savedComm);
          }
        }

        await tx.insert(adminActivityLogs).values({
          id: `admlog_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
          action: 'MANUAL_PAYMENT_RECORDED',
          entityType: 'SUBSCRIPTION_PAYMENT',
          entityId: paymentId,
          previousValue: `endsAt=${companyRow.subscriptionEndsAt || 'none'}`,
          newValue: `NGN ${finalAmt.toLocaleString()} (${billingCycle}, ${durationDays}d), endsAt=${endAt}`,
          performedBy: performer,
          details: `Manually recorded NGN ${finalAmt.toLocaleString()} ${planName} payment for '${companyRow.name}' (${companyRow.code}). Subscription active until ${endAt}.`,
          timestamp: now,
        });

        return {
          payment: mapSubscriptionPayment(savedPayment),
          company: mapCompany(updatedCompany),
          commission: createdCommission,
        };
      });
    } catch (err) {
      wrapDbError('adminRecordManualPayment', err);
    }
  },

  async getAdminSubscriptions(filter = 'all', search = '') {
    try {
      await ensureLegacyDataMigrated();
      const [compRows, payRows, settings] = await Promise.all([
        db.select().from(companies).orderBy(desc(companies.createdAt)),
        db.select().from(subscriptionPayments).orderBy(desc(subscriptionPayments.createdAt)),
        this.getPlatformSettings(),
      ]);

      const latestPayByCompany = new Map<string, SubscriptionPayment>();
      for (const p of payRows) {
        if (!latestPayByCompany.has(p.companyId)) {
          latestPayByCompany.set(p.companyId, mapSubscriptionPayment(p));
        }
      }

      const q = search.trim().toLowerCase();

      const companyItems = compRows
        .map((r) => {
          const comp = mapCompany(r);
          const sub = computeSubscriptionInfo(comp, settings);
          const latestPay = latestPayByCompany.get(comp.id) || null;
          return {
            companyId: comp.id,
            companyName: comp.name,
            companyCode: comp.code || '',
            contactEmail: comp.contactEmail,
            subscriptionStatus: sub.effectiveStatus,
            subscriptionType:
              sub.effectiveStatus === 'active'
                ? `${sub.subscriptionTier === 'business' ? 'BUSINESS' : 'PRO'} ${comp.subscriptionPlanType === 'annual' ? 'Annual' : 'Monthly'}`
                : sub.effectiveStatus === 'trial'
                ? 'Free Trial'
                : `${sub.subscriptionTier === 'business' ? 'BUSINESS' : 'PRO'} ${comp.subscriptionPlanType === 'annual' ? 'Annual (Expired)' : 'Monthly'}`,
            amountNgn:
              latestPay?.amountNgn ??
              (comp.subscriptionPlanType === 'annual' ? sub.renewalAnnualPriceNgn : sub.renewalMonthlyPriceNgn),
            paymentStatus: latestPay?.status || 'none',
            paymentDate: latestPay?.reviewedAt || latestPay?.createdAt || null,
            subscriptionStartDate:
              sub.effectiveStatus === 'trial' ? comp.trialStartsAt || comp.createdAt : comp.subscriptionStartsAt || null,
            subscriptionExpiryDate:
              sub.effectiveStatus === 'trial' ? comp.trialEndsAt || null : comp.subscriptionEndsAt || comp.trialEndsAt || null,
            daysRemaining: sub.daysRemaining,
            subscription: sub,
          };
        })
        .filter((item) => {
          if (q && !item.companyName.toLowerCase().includes(q) && !item.companyCode.toLowerCase().includes(q)) {
            return false;
          }
          if (filter === 'active') return item.subscriptionStatus === 'active';
          if (filter === 'expired') return item.subscriptionStatus === 'expired';
          if (filter === 'trial') return item.subscriptionStatus === 'trial';
          return true;
        });

      const paymentItems = payRows
        .map(mapSubscriptionPayment)
        .filter((p) => {
          if (q && !p.companyName.toLowerCase().includes(q) && !p.companyCode.toLowerCase().includes(q)) {
            return false;
          }
          if (filter === 'pending_payments') return p.status === 'pending';
          if (filter === 'completed_payments') return p.status === 'approved';
          return true;
        });

      return {
        companies: companyItems,
        payments: paymentItems,
        counts: {
          allCompanies: compRows.length,
          active: compRows.filter((c) => computeSubscriptionInfo(mapCompany(c), settings).effectiveStatus === 'active').length,
          expired: compRows.filter((c) => computeSubscriptionInfo(mapCompany(c), settings).effectiveStatus === 'expired').length,
          trial: compRows.filter((c) => computeSubscriptionInfo(mapCompany(c), settings).effectiveStatus === 'trial').length,
          pendingPayments: payRows.filter((p) => p.status === 'pending').length,
          completedPayments: payRows.filter((p) => p.status === 'approved').length,
        },
      };
    } catch (err) {
      wrapDbError('getAdminSubscriptions', err);
    }
  },

  async getAdminAnalytics(params: {
    range?: string;
    dateFrom?: string;
    dateTo?: string;
  }) {
    try {
      await ensureLegacyDataMigrated();
      const [compRows, userRows, consignmentRows, collectionRows, paymentRows, settings] = await Promise.all([
        db.select().from(companies),
        db.select({
          id: users.id,
          companyId: users.companyId,
          createdAt: users.createdAt,
          lastLoginAt: users.lastLoginAt,
        }).from(users),
        db.select({
          id: consignments.id,
          companyId: consignments.companyId,
          parcelCount: consignments.parcelCount,
          collectedCount: consignments.collectedCount,
          remainingCount: consignments.remainingCount,
          createdAt: consignments.createdAt,
          updatedAt: consignments.updatedAt,
        }).from(consignments),
        db.select({
          id: collections.id,
          companyId: collections.companyId,
          quantityCollected: collections.quantityCollected,
          timestamp: collections.timestamp,
        }).from(collections),
        db.select().from(subscriptionPayments),
        this.getPlatformSettings(),
      ]);

      const now = new Date();
      const startOfUtcDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0));
      const endOfUtcDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 23, 59, 59, 999));

      const range = params.range || 'this_month';
      let startDate: Date;
      let endDate: Date;

      if (range === 'today') {
        startDate = startOfUtcDay(now);
        endDate = endOfUtcDay(now);
      } else if (range === 'yesterday') {
        const y = new Date(now.getTime() - DAY_MS);
        startDate = startOfUtcDay(y);
        endDate = endOfUtcDay(y);
      } else if (range === 'this_week') {
        const todayStart = startOfUtcDay(now);
        const dow = todayStart.getUTCDay();
        const diff = dow === 0 ? 6 : dow - 1;
        startDate = new Date(todayStart.getTime() - diff * DAY_MS);
        endDate = endOfUtcDay(now);
      } else if (range === 'previous_month') {
        startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1, 0, 0, 0, 0));
        endDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0, 23, 59, 59, 999));
      } else if (range === 'this_year') {
        startDate = new Date(Date.UTC(now.getUTCFullYear(), 0, 1, 0, 0, 0, 0));
        endDate = endOfUtcDay(now);
      } else if (range === 'custom' && params.dateFrom && params.dateTo) {
        const df = new Date(params.dateFrom);
        const dt = new Date(params.dateTo);
        if (isNaN(df.getTime()) || isNaN(dt.getTime())) {
          throw new ValidationError('Invalid custom date range provided.');
        }
        startDate = startOfUtcDay(df);
        endDate = endOfUtcDay(dt);
        if (endDate < startDate) {
          throw new ValidationError('End date must be on or after start date.');
        }
      } else {
        // this_month default
        startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
        endDate = endOfUtcDay(now);
      }

      const startIso = startDate.toISOString();
      const endIso = endDate.toISOString();
      const spanDays = Math.max(1, Math.ceil((endDate.getTime() - startDate.getTime()) / DAY_MS));
      const granularity: 'hour' | 'day' | 'month' =
        range === 'today' || range === 'yesterday'
          ? 'hour'
          : range === 'this_year' || spanDays > 90
          ? 'month'
          : 'day';

      const makeBucketKey = (iso: string): string => {
        if (granularity === 'hour') return iso.slice(0, 13); // YYYY-MM-DDTHH
        if (granularity === 'month') return iso.slice(0, 7); // YYYY-MM
        return iso.slice(0, 10); // YYYY-MM-DD
      };

      // Build ordered buckets covering [startDate, endDate]
      const buckets: Array<{ key: string; label: string }> = [];
      if (granularity === 'hour') {
        for (let h = 0; h < 24; h++) {
          const dt = new Date(startDate.getTime() + h * 3600 * 1000);
          const key = dt.toISOString().slice(0, 13);
          buckets.push({ key, label: `${String(h).padStart(2, '0')}:00` });
        }
      } else if (granularity === 'month') {
        let y = startDate.getUTCFullYear();
        let m = startDate.getUTCMonth();
        const endY = endDate.getUTCFullYear();
        const endM = endDate.getUTCMonth();
        while (y < endY || (y === endY && m <= endM)) {
          const dt = new Date(Date.UTC(y, m, 1));
          const key = dt.toISOString().slice(0, 7);
          buckets.push({
            key,
            label: dt.toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' }),
          });
          m++;
          if (m > 11) {
            m = 0;
            y++;
          }
        }
      } else {
        for (let dMs = startDate.getTime(); dMs <= endDate.getTime(); dMs += DAY_MS) {
          const dt = new Date(dMs);
          const key = dt.toISOString().slice(0, 10);
          buckets.push({
            key,
            label: dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }),
          });
        }
      }

      const inRange = (iso?: string | null) => !!iso && iso >= startIso && iso <= endIso;

      const compByBucket = new Map<string, number>();
      const userByBucket = new Map<string, number>();
      const consByBucket = new Map<string, { consignments: number; parcelsReceived: number }>();
      const collByBucket = new Map<string, number>();
      const revByBucket = new Map<string, { revenueNgn: number; paymentsCount: number }>();

      const activeCompanyIdsInPeriod = new Set<string>();

      for (const c of compRows) {
        if (inRange(c.createdAt)) {
          const k = makeBucketKey(c.createdAt);
          compByBucket.set(k, (compByBucket.get(k) || 0) + 1);
        }
      }
      for (const u of userRows) {
        if (inRange(u.createdAt)) {
          const k = makeBucketKey(u.createdAt);
          userByBucket.set(k, (userByBucket.get(k) || 0) + 1);
        }
        if (inRange(u.lastLoginAt)) {
          activeCompanyIdsInPeriod.add(u.companyId);
        }
      }
      for (const c of consignmentRows) {
        if (inRange(c.createdAt)) {
          const k = makeBucketKey(c.createdAt);
          const cur = consByBucket.get(k) || { consignments: 0, parcelsReceived: 0 };
          cur.consignments += 1;
          cur.parcelsReceived += Number(c.parcelCount || 0);
          consByBucket.set(k, cur);
          activeCompanyIdsInPeriod.add(c.companyId);
        } else if (inRange(c.updatedAt)) {
          activeCompanyIdsInPeriod.add(c.companyId);
        }
      }
      for (const col of collectionRows) {
        if (inRange(col.timestamp)) {
          const k = makeBucketKey(col.timestamp);
          collByBucket.set(k, (collByBucket.get(k) || 0) + Number(col.quantityCollected || 0));
          activeCompanyIdsInPeriod.add(col.companyId);
        }
      }
      for (const p of paymentRows) {
        const payTs = p.reviewedAt || p.createdAt;
        if (p.status === 'approved' && inRange(payTs)) {
          const k = makeBucketKey(payTs);
          const cur = revByBucket.get(k) || { revenueNgn: 0, paymentsCount: 0 };
          cur.revenueNgn += Number(p.amountNgn || 0);
          cur.paymentsCount += 1;
          revByBucket.set(k, cur);
        }
      }

      // Monthly consignments (last 12 months / period months)
      const monthBucketsMap = new Map<string, { label: string; consignments: number; parcelsReceived: number }>();
      for (let i = 5; i >= 0; i--) {
        const dt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
        const key = dt.toISOString().slice(0, 7);
        monthBucketsMap.set(key, {
          label: dt.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }),
          consignments: 0,
          parcelsReceived: 0,
        });
      }
      for (const c of consignmentRows) {
        const mk = (c.createdAt || '').slice(0, 7);
        const bucket = monthBucketsMap.get(mk);
        if (bucket) {
          bucket.consignments += 1;
          bucket.parcelsReceived += Number(c.parcelCount || 0);
        }
      }

      // Platform Adoption & Individual Company Breakdown
      const companyAnalytics = compRows.map((row) => {
        const comp = mapCompany(row);
        const sub = computeSubscriptionInfo(comp, settings);
        const cCons = consignmentRows.filter((x) => x.companyId === comp.id);
        const cUsers = userRows.filter((x) => x.companyId === comp.id);
        const cCols = collectionRows.filter((x) => x.companyId === comp.id);

        let lastAct = comp.createdAt;
        const bump = (t?: string | null) => {
          if (t && t > lastAct) lastAct = t;
        };
        for (const u of cUsers) bump(u.lastLoginAt || u.createdAt);
        for (const x of cCons) bump(x.updatedAt || x.createdAt);
        for (const x of cCols) bump(x.timestamp);

        const periodConsignments = cCons.filter((x) => inRange(x.createdAt));
        const periodCollections = cCols.filter((x) => inRange(x.timestamp));

        return {
          id: comp.id,
          name: comp.name,
          code: comp.code || '',
          registrationDate: comp.createdAt,
          consignmentsCount: cCons.length,
          parcelsReceived: cCons.reduce((s, x) => s + Number(x.parcelCount || 0), 0),
          parcelsCollected: cCons.reduce((s, x) => s + Number(x.collectedCount || 0), 0),
          pendingCollections: cCons.reduce((s, x) => s + Math.max(0, Number(x.remainingCount || 0)), 0),
          periodConsignmentsCount: periodConsignments.length,
          periodParcelsReceived: periodConsignments.reduce((s, x) => s + Number(x.parcelCount || 0), 0),
          periodParcelsCollected: periodCollections.reduce((s, x) => s + Number(x.quantityCollected || 0), 0),
          registeredUsers: cUsers.length,
          lastActivityAt: lastAct,
          isActiveInPeriod: activeCompanyIdsInPeriod.has(comp.id),
          subscriptionStatus: sub.effectiveStatus,
          planName: sub.planName,
        };
      });

      const activeUsageCompanies = companyAnalytics.filter((c) => c.isActiveInPeriod);
      const zeroActivityCompanies = companyAnalytics.filter((c) => !c.isActiveInPeriod);

      return {
        range,
        startDate: startIso,
        endDate: endIso,
        granularity,
        summary: {
          newCompanies: compRows.filter((c) => inRange(c.createdAt)).length,
          newUsers: userRows.filter((u) => inRange(u.createdAt)).length,
          consignmentsCount: consignmentRows.filter((c) => inRange(c.createdAt)).length,
          parcelsReceived: consignmentRows
            .filter((c) => inRange(c.createdAt))
            .reduce((s, c) => s + Number(c.parcelCount || 0), 0),
          parcelsCollected: collectionRows
            .filter((col) => inRange(col.timestamp))
            .reduce((s, col) => s + Number(col.quantityCollected || 0), 0),
          subscriptionRevenueNgn: paymentRows
            .filter((p) => p.status === 'approved' && inRange(p.reviewedAt || p.createdAt))
            .reduce((s, p) => s + Number(p.amountNgn || 0), 0),
        },
        charts: {
          companyGrowth: buckets.map((b) => ({
            dateKey: b.key,
            label: b.label,
            count: compByBucket.get(b.key) || 0,
          })),
          userGrowth: buckets.map((b) => ({
            dateKey: b.key,
            label: b.label,
            count: userByBucket.get(b.key) || 0,
          })),
          dailyConsignments: buckets.map((b) => ({
            dateKey: b.key,
            label: b.label,
            consignments: consByBucket.get(b.key)?.consignments || 0,
            parcelsReceived: consByBucket.get(b.key)?.parcelsReceived || 0,
          })),
          monthlyConsignments: Array.from(monthBucketsMap.entries()).map(([dateKey, v]) => ({
            dateKey,
            label: v.label,
            consignments: v.consignments,
            parcelsReceived: v.parcelsReceived,
          })),
          parcelsReceivedVsCollected: buckets.map((b) => ({
            dateKey: b.key,
            label: b.label,
            received: consByBucket.get(b.key)?.parcelsReceived || 0,
            collected: collByBucket.get(b.key) || 0,
          })),
          subscriptionRevenueOverTime: buckets.map((b) => ({
            dateKey: b.key,
            label: b.label,
            revenueNgn: revByBucket.get(b.key)?.revenueNgn || 0,
            paymentsCount: revByBucket.get(b.key)?.paymentsCount || 0,
          })),
        },
        adoption: {
          totalCompanies: compRows.length,
          activeCount: activeUsageCompanies.length,
          zeroActivityCount: zeroActivityCompanies.length,
          adoptionRatePct: compRows.length > 0 ? Math.round((activeUsageCompanies.length / compRows.length) * 100) : 0,
          activeCompanies: activeUsageCompanies.map((c) => ({ id: c.id, name: c.name, code: c.code, lastActivityAt: c.lastActivityAt })),
          zeroActivityCompanies: zeroActivityCompanies.map((c) => ({ id: c.id, name: c.name, code: c.code, lastActivityAt: c.lastActivityAt })),
        },
        companyAnalytics,
      };
    } catch (err) {
      wrapDbError('getAdminAnalytics', err);
    }
  },

  // ==========================================
  // IN-APP NOTIFICATIONS & ANNOUNCEMENTS
  // ==========================================

  async adminCreateNotification(params: {
    title: string;
    message: string;
    targetType: 'all' | 'company';
    targetCompanyId?: string;
    createdBy?: string;
  }): Promise<InAppNotification> {
    try {
      await ensureLegacyDataMigrated();
      const title = (params.title || '').trim();
      const message = (params.message || '').trim();
      if (!title || !message) {
        throw new ValidationError('Notification title and message content are both required.');
      }
      if (params.targetType !== 'all' && params.targetType !== 'company') {
        throw new ValidationError('Target recipient must be either All Companies or a Specific Company.');
      }

      let targetCompanyId: string | null = null;
      let targetCompanyName: string | null = null;

      if (params.targetType === 'company') {
        if (!params.targetCompanyId?.trim()) {
          throw new ValidationError('Please select a specific recipient company.');
        }
        const compRows = await db
          .select()
          .from(companies)
          .where(eq(companies.id, params.targetCompanyId.trim()))
          .limit(1);
        if (!compRows[0]) {
          throw new ValidationError('Selected recipient company was not found.', 404);
        }
        targetCompanyId = compRows[0].id;
        targetCompanyName = `${compRows[0].name} (${compRows[0].code})`;
      }

      const performer = params.createdBy?.trim() || 'Platform Owner';
      const now = new Date().toISOString();

      const [saved] = await db
        .insert(inAppNotifications)
        .values({
          id: `notif_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
          title,
          message,
          targetType: params.targetType,
          targetCompanyId,
          targetCompanyName,
          createdBy: performer,
          createdAt: now,
        })
        .returning();

      await this.logAdminActivity({
        action: 'NOTIFICATION_SENT',
        entityType: 'IN_APP_NOTIFICATION',
        entityId: saved.id,
        previousValue: null,
        newValue: `Target=${params.targetType === 'all' ? 'ALL_COMPANIES' : targetCompanyName}, Title=${title}`,
        performedBy: performer,
        details: `Sent in-app notification '${title}' to ${params.targetType === 'all' ? 'All Registered Companies' : targetCompanyName}.`,
      });

      return mapInAppNotification(saved);
    } catch (err) {
      wrapDbError('adminCreateNotification', err);
    }
  },

  async adminGetNotifications(limit = 100): Promise<InAppNotification[]> {
    try {
      await ensureLegacyDataMigrated();
      const [rows, reads] = await Promise.all([
        db.select().from(inAppNotifications).orderBy(desc(inAppNotifications.createdAt)).limit(limit),
        db.select({ notificationId: notificationReads.notificationId }).from(notificationReads),
      ]);

      const readCountMap = new Map<string, number>();
      for (const r of reads) {
        readCountMap.set(r.notificationId, (readCountMap.get(r.notificationId) || 0) + 1);
      }

      return rows.map((r) => ({
        ...mapInAppNotification(r),
        readCount: readCountMap.get(r.id) || 0,
      }));
    } catch (err) {
      wrapDbError('adminGetNotifications', err);
    }
  },

  async getCompanyNotifications(
    companyId: string,
    userId: string
  ): Promise<{ notifications: InAppNotification[]; unreadCount: number }> {
    try {
      await ensureLegacyDataMigrated();
      const [notifRows, readRows, deletedRows] = await Promise.all([
        db
          .select()
          .from(inAppNotifications)
          .where(
            or(
              eq(inAppNotifications.targetType, 'all'),
              and(eq(inAppNotifications.targetType, 'company'), eq(inAppNotifications.targetCompanyId, companyId))
            )
          )
          .orderBy(desc(inAppNotifications.createdAt))
          .limit(100),
        db
          .select()
          .from(notificationReads)
          .where(and(eq(notificationReads.userId, userId), eq(notificationReads.companyId, companyId))),
        db
          .select({ notificationId: notificationDeletions.notificationId })
          .from(notificationDeletions)
          .where(and(eq(notificationDeletions.userId, userId), eq(notificationDeletions.companyId, companyId))),
      ]);

      const deletedSet = new Set<string>(deletedRows.map((d) => d.notificationId));
      const readMap = new Map<string, string>(readRows.map((r) => [r.notificationId, r.readAt]));
      const items: InAppNotification[] = notifRows
        .filter((n) => !deletedSet.has(n.id))
        .map((n) => {
          const readAt = readMap.get(n.id) || null;
          return {
            ...mapInAppNotification(n),
            isRead: !!readAt,
            readAt,
          };
        });

      return {
        notifications: items,
        unreadCount: items.filter((i) => !i.isRead).length,
      };
    } catch (err) {
      wrapDbError('getCompanyNotifications', err);
    }
  },

  async markNotificationRead(notificationId: string, companyId: string, userId: string): Promise<boolean> {
    try {
      await ensureLegacyDataMigrated();
      const rows = await db
        .select()
        .from(inAppNotifications)
        .where(
          and(
            eq(inAppNotifications.id, notificationId),
            or(
              eq(inAppNotifications.targetType, 'all'),
              and(eq(inAppNotifications.targetType, 'company'), eq(inAppNotifications.targetCompanyId, companyId))
            )
          )
        )
        .limit(1);

      if (!rows[0]) {
        throw new ValidationError('Notification not found for your company.', 404);
      }

      await db
        .insert(notificationReads)
        .values({
          id: `nread_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
          notificationId,
          companyId,
          userId,
          readAt: new Date().toISOString(),
        })
        .onConflictDoNothing();

      return true;
    } catch (err) {
      wrapDbError('markNotificationRead', err);
    }
  },

  async markNotificationUnread(notificationId: string, companyId: string, userId: string): Promise<boolean> {
    try {
      await ensureLegacyDataMigrated();
      const rows = await db
        .select()
        .from(inAppNotifications)
        .where(
          and(
            eq(inAppNotifications.id, notificationId),
            or(
              eq(inAppNotifications.targetType, 'all'),
              and(eq(inAppNotifications.targetType, 'company'), eq(inAppNotifications.targetCompanyId, companyId))
            )
          )
        )
        .limit(1);

      if (!rows[0]) {
        throw new ValidationError('Notification not found for your company.', 404);
      }

      await db
        .delete(notificationReads)
        .where(
          and(
            eq(notificationReads.notificationId, notificationId),
            eq(notificationReads.companyId, companyId),
            eq(notificationReads.userId, userId)
          )
        );

      return true;
    } catch (err) {
      wrapDbError('markNotificationUnread', err);
    }
  },

  async deleteUserNotification(notificationId: string, companyId: string, userId: string): Promise<boolean> {
    try {
      await ensureLegacyDataMigrated();
      const rows = await db
        .select()
        .from(inAppNotifications)
        .where(
          and(
            eq(inAppNotifications.id, notificationId),
            or(
              eq(inAppNotifications.targetType, 'all'),
              and(eq(inAppNotifications.targetType, 'company'), eq(inAppNotifications.targetCompanyId, companyId))
            )
          )
        )
        .limit(1);

      if (!rows[0]) {
        throw new ValidationError('Notification not found for your company.', 404);
      }

      await db
        .insert(notificationDeletions)
        .values({
          id: `ndel_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
          notificationId,
          companyId,
          userId,
          deletedAt: new Date().toISOString(),
        })
        .onConflictDoNothing();

      await db
        .delete(notificationReads)
        .where(
          and(
            eq(notificationReads.notificationId, notificationId),
            eq(notificationReads.companyId, companyId),
            eq(notificationReads.userId, userId)
          )
        );

      return true;
    } catch (err) {
      wrapDbError('deleteUserNotification', err);
    }
  },

  async markAllNotificationsRead(companyId: string, userId: string): Promise<number> {
    try {
      await ensureLegacyDataMigrated();
      const { notifications } = await this.getCompanyNotifications(companyId, userId);
      const unread = notifications.filter((n) => !n.isRead);
      if (unread.length === 0) return 0;

      const now = new Date().toISOString();
      await db
        .insert(notificationReads)
        .values(
          unread.map((n, idx) => ({
            id: `nread_${Date.now()}_${idx}_${Math.floor(Math.random() * 10000)}`,
            notificationId: n.id,
            companyId,
            userId,
            readAt: now,
          }))
        )
        .onConflictDoNothing();

      return unread.length;
    } catch (err) {
      wrapDbError('markAllNotificationsRead', err);
    }
  },

  async getAdminActivityLogs(limit: number = 250): Promise<AdminActivityLog[]> {
    try {
      await ensureLegacyDataMigrated();
      const rows = await db
        .select()
        .from(adminActivityLogs)
        .orderBy(desc(adminActivityLogs.timestamp))
        .limit(limit);
      return rows.map(mapAdminActivityLog);
    } catch (err) {
      wrapDbError('getAdminActivityLogs', err);
    }
  },

  async getExportConsignmentsData(params: {
    companyId: string;
    scope: 'all' | 'selected' | 'date_range';
    selectedIds?: string[];
    dateFrom?: string;
    dateTo?: string;
  }) {
    try {
      await ensureLegacyDataMigrated();
      const [company, allConsignments, allCollections] = await Promise.all([
        this.getCompany(params.companyId),
        this.getConsignments(params.companyId),
        this.getCollections(params.companyId),
      ]);

      let filtered = allConsignments;
      if (params.scope === 'selected') {
        const idSet = new Set(params.selectedIds || []);
        filtered = allConsignments.filter((c) => idSet.has(c.id));
      } else if (params.scope === 'date_range') {
        const fromStr = (params.dateFrom || '').trim();
        const toStr = (params.dateTo || '').trim();
        filtered = allConsignments.filter((c) => {
          const regDate = (c.createdAt || c.receivedAt || '').slice(0, 10);
          if (fromStr && regDate < fromStr) return false;
          if (toStr && regDate > toStr) return false;
          return true;
        });
      }

      const latestCollectionDateByConsignment = new Map<string, string>();
      for (const col of allCollections) {
        const prev = latestCollectionDateByConsignment.get(col.consignmentId);
        if (!prev || col.timestamp > prev) {
          latestCollectionDateByConsignment.set(col.consignmentId, col.timestamp);
        }
      }

      const exportDate = new Date().toISOString();
      return {
        companyName: company?.name || 'STOQWISE Company',
        exportDate,
        rows: filtered.map((c) => ({
          id: c.id,
          waybillCode: c.code,
          registrationDate: c.createdAt || c.receivedAt,
          senderName: c.senderName || '',
          senderPhone: c.senderPhone || '',
          receiverName: c.receiverName || '',
          receiverPhone: c.receiverPhone || '',
          description: c.description || '',
          quantity: c.parcelCount,
          collectedCount: c.collectedCount,
          remainingCount: c.remainingCount,
          driverName: c.driverName || '',
          driverPhone: c.driverPhone || '',
          busNumber: c.vehicleNumber || '',
          keptLocation: c.storageLocation || '',
          parcelStatus: c.status,
          collectionDate: latestCollectionDateByConsignment.get(c.id) || '',
          companyName: company?.name || '',
          exportDate,
        })),
      };
    } catch (err) {
      wrapDbError('getExportConsignmentsData', err);
    }
  },
};
