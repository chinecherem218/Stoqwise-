import { relations } from 'drizzle-orm';
import { pgTable, text, integer, boolean, real, jsonb, uniqueIndex } from 'drizzle-orm/pg-core';
import type { UserPermissions } from '../types.ts';

export const companies = pgTable('companies', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  code: text('code').notNull().unique(),
  profile: text('profile'),
  contactEmail: text('contact_email').notNull(),
  contactPhone: text('contact_phone').notNull().default(''),
  address: text('address').notNull().default(''),
  state: text('state').notNull().default('Lagos'),
  cacNumber: text('cac_number'),
  subscriptionStatus: text('subscription_status').notNull().default('trial'),
  trialStartsAt: text('trial_starts_at'),
  trialEndsAt: text('trial_ends_at'),
  subscriptionStartsAt: text('subscription_starts_at'),
  subscriptionEndsAt: text('subscription_ends_at'),
  subscriptionPlanType: text('subscription_plan_type'),
  subscriptionTier: text('subscription_tier').notNull().default('pro'),
  lockedMonthlyPriceNgn: integer('locked_monthly_price_ngn'),
  lockedAnnualPriceNgn: integer('locked_annual_price_ngn'),
  isSuspended: boolean('is_suspended').notNull().default(false),
  suspendedAt: text('suspended_at'),
  suspendedReason: text('suspended_reason'),
  referredByUserId: text('referred_by_user_id'),
  referredByReferrerId: text('referred_by_referrer_id'),
  referredByCode: text('referred_by_code'),
  referredByUsername: text('referred_by_username'),
  aiScannerEnabled: boolean('ai_scanner_enabled').notNull().default(true),
  customerTrackingEnabled: boolean('customer_tracking_enabled').notNull().default(true),
  createdAt: text('created_at').notNull(),
});

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  companyId: text('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  fullName: text('full_name').notNull(),
  username: text('username'),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(true),
  passwordHash: text('password_hash').notNull(),
  salt: text('salt').notNull(),
  role: text('role').notNull(),
  departmentId: text('department_id'),
  branchId: text('branch_id'),
  preferredBranchId: text('preferred_branch_id'),
  permissions: jsonb('permissions').$type<UserPermissions>().notNull(),
  status: text('status').notNull().default('active'),
  createdAt: text('created_at').notNull(),
  lastLoginAt: text('last_login_at'),
});

export const departments = pgTable('departments', {
  id: text('id').primaryKey(),
  companyId: text('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  status: text('status').notNull().default('active'),
  createdAt: text('created_at').notNull(),
});

export const branches = pgTable('branches', {
  id: text('id').primaryKey(),
  companyId: text('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  code: text('code').notNull(),
  address: text('address').notNull().default(''),
  state: text('state').notNull().default('Lagos'),
  phone: text('phone').notNull().default(''),
  isHeadquarters: boolean('is_headquarters').notNull().default(false),
  status: text('status').notNull().default('active'),
  createdAt: text('created_at').notNull(),
});

export const drivers = pgTable('drivers', {
  id: text('id').primaryKey(),
  companyId: text('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  fullName: text('full_name').notNull(),
  phoneNumber: text('phone_number').notNull().default(''),
  motorNumber: text('motor_number'),
  licenseNumber: text('license_number'),
  notes: text('notes'),
  createdAt: text('created_at').notNull(),
});

export const vehicles = pgTable('vehicles', {
  id: text('id').primaryKey(),
  companyId: text('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  vehicleNumber: text('vehicle_number').notNull(),
  vehicleType: text('vehicle_type').notNull().default('Commercial Bus / Van'),
  driverId: text('driver_id'),
  notes: text('notes'),
  createdAt: text('created_at').notNull(),
});

export const consignments = pgTable('consignments', {
  id: text('id').primaryKey(),
  companyId: text('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  companyCode: text('company_code'),
  code: text('code').notNull().unique(),
  fromCity: text('from_city'),
  toCity: text('to_city'),
  senderName: text('sender_name'),
  senderPhone: text('sender_phone'),
  receiverName: text('receiver_name'),
  receiverPhone: text('receiver_phone'),
  driverId: text('driver_id'),
  driverName: text('driver_name'),
  driverPhone: text('driver_phone'),
  vehicleId: text('vehicle_id'),
  vehicleNumber: text('vehicle_number'),
  branchId: text('branch_id').notNull().default(''),
  originBranchId: text('origin_branch_id'),
  destinationBranchId: text('destination_branch_id'),
  departmentId: text('department_id'),
  registeredByUserId: text('registered_by_user_id').notNull(),
  registeredByName: text('registered_by_name').notNull(),
  isCustomerInitiated: boolean('is_customer_initiated').default(false),
  parcelCount: integer('parcel_count').notNull().default(1),
  collectedCount: integer('collected_count').notNull().default(0),
  remainingCount: integer('remaining_count').notNull().default(1),
  status: text('status').notNull().default('in_storage'),
  storageLocation: text('storage_location').notNull().default('Storehouse Floor'),
  description: text('description').notNull().default(''),
  photos: jsonb('photos').$type<string[]>().notNull().default([]),
  isDamaged: boolean('is_damaged').notNull().default(false),
  damageNotes: text('damage_notes'),
  damagePhotos: jsonb('damage_photos').$type<string[]>().notNull().default([]),
  dispatchedAt: text('dispatched_at'),
  arrivalConfirmedAt: text('arrival_confirmed_at'),
  verifiedByUserId: text('verified_by_user_id'),
  verifiedByName: text('verified_by_name'),
  receivedByUserId: text('received_by_user_id'),
  receivedByName: text('received_by_name'),
  receivedAt: text('received_at').notNull(),
  waybillPaymentStatus: text('waybill_payment_status'),
  waybillPrice: real('waybill_price'),
  waybillPaidAt: text('waybill_paid_at'),
  storekeepingPaymentStatus: text('storekeeping_payment_status'),
  storekeepingPrice: real('storekeeping_price'),
  storekeepingPaidAt: text('storekeeping_paid_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const collections = pgTable('collections', {
  id: text('id').primaryKey(),
  companyId: text('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  consignmentId: text('consignment_id').notNull(),
  consignmentCode: text('consignment_code').notNull(),
  quantityCollected: integer('quantity_collected').notNull(),
  remainingAfter: integer('remaining_after').notNull(),
  collectorName: text('collector_name'),
  collectorPhone: text('collector_phone'),
  collectorIdType: text('collector_id_type'),
  notes: text('notes'),
  waybillAmountPaid: real('waybill_amount_paid'),
  storekeepingAmountPaid: real('storekeeping_amount_paid'),
  paymentRecordedAt: text('payment_recorded_at'),
  collectedByUserId: text('collected_by_user_id').notNull(),
  collectedByName: text('collected_by_name').notNull(),
  branchId: text('branch_id').notNull().default(''),
  timestamp: text('timestamp').notNull(),
});

export const damageReports = pgTable('damage_reports', {
  id: text('id').primaryKey(),
  companyId: text('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  consignmentId: text('consignment_id').notNull(),
  consignmentCode: text('consignment_code').notNull(),
  description: text('description').notNull(),
  severity: text('severity').notNull().default('moderate'),
  photos: jsonb('photos').$type<string[]>().notNull().default([]),
  reportedByUserId: text('reported_by_user_id').notNull(),
  reportedByName: text('reported_by_name').notNull(),
  branchId: text('branch_id').notNull().default(''),
  timestamp: text('timestamp').notNull(),
});

export const missingReports = pgTable('missing_reports', {
  id: text('id').primaryKey(),
  companyId: text('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  branchId: text('branch_id').notNull().default(''),
  consignmentCode: text('consignment_code').notNull(),
  reportedByUserId: text('reported_by_user_id').notNull(),
  reportedByName: text('reported_by_name').notNull(),
  reportedAt: text('reported_at').notNull(),
  missingCount: integer('missing_count').notNull().default(1),
  lastKnownLocation: text('last_known_location').notNull().default('Unknown Shelf'),
  investigationStatus: text('investigation_status').notNull().default('investigating'),
  notes: text('notes').notNull().default(''),
});

export const auditLogs = pgTable('audit_logs', {
  id: text('id').primaryKey(),
  companyId: text('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull(),
  userName: text('user_name').notNull(),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull(),
  previousValue: text('previous_value'),
  newValue: text('new_value'),
  details: text('details'),
  timestamp: text('timestamp').notNull(),
});

export const dailySummaries = pgTable('daily_summaries', {
  id: text('id').primaryKey(),
  companyId: text('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  date: text('date').notNull(),
  consignmentsReceived: integer('consignments_received').notNull().default(0),
  parcelsReceived: integer('parcels_received').notNull().default(0),
  parcelsCollected: integer('parcels_collected').notNull().default(0),
  damagedParcels: integer('damaged_parcels').notNull().default(0),
  parcelsRemaining: integer('parcels_remaining').notNull().default(0),
  discrepanciesNote: text('discrepancies_note'),
  generatedAt: text('generated_at').notNull(),
});

export const deletedWaybillCodes = pgTable('deleted_waybill_codes', {
  code: text('code').primaryKey(),
  deletedAt: text('deleted_at').notNull(),
});

export const policyAcceptances = pgTable('policy_acceptances', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  companyId: text('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  documentType: text('document_type').notNull(),
  documentName: text('document_name').notNull(),
  version: text('version').notNull(),
  acceptedAt: text('accepted_at').notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
});

export const emailVerifications = pgTable('email_verifications', {
  id: text('id').primaryKey(),
  email: text('email').notNull(),
  purpose: text('purpose').notNull(),
  codeHash: text('code_hash').notNull(),
  attempts: integer('attempts').notNull().default(0),
  maxAttempts: integer('max_attempts').notNull().default(5),
  used: boolean('used').notNull().default(false),
  verifiedToken: text('verified_token'),
  verifiedTokenUsed: boolean('verified_token_used').notNull().default(false),
  verifiedAt: text('verified_at'),
  expiresAt: text('expires_at').notNull(),
  lastSentAt: text('last_sent_at').notNull(),
  createdAt: text('created_at').notNull(),
});

export const platformSettings = pgTable('platform_settings', {
  id: text('id').primaryKey(),
  ownerEmail: text('owner_email'),
  ownerPasswordHash: text('owner_password_hash'),
  ownerPasswordSalt: text('owner_password_salt'),
  ownerSetupCompleted: boolean('owner_setup_completed').notNull().default(false),
  ownerSetupCompletedAt: text('owner_setup_completed_at'),
  ownerPasswordUpdatedAt: text('owner_password_updated_at'),
  proPriceNgn: integer('pro_price_ngn').notNull().default(10000),
  annualPriceNgn: integer('annual_price_ngn').notNull().default(100000),
  businessPriceNgn: integer('business_price_ngn').notNull().default(15000),
  businessAnnualPriceNgn: integer('business_annual_price_ngn').notNull().default(150000),
  trialDays: integer('trial_days').notNull().default(14),
  commissionPercentage: real('commission_percentage').notNull().default(30),
  paymentBankName: text('payment_bank_name').notNull().default('PalmPay'),
  paymentAccountName: text('payment_account_name').notNull().default('OGADINMA PRINCE UCHENDU'),
  paymentAccountNumber: text('payment_account_number').notNull().default('09126254032'),
  textbeeEncryptionSeed: text('textbee_encryption_seed'),
  updatedAt: text('updated_at').notNull(),
});

export const pricingHistory = pgTable('pricing_history', {
  id: text('id').primaryKey(),
  previousMonthlyPriceNgn: integer('previous_monthly_price_ngn').notNull(),
  newMonthlyPriceNgn: integer('new_monthly_price_ngn').notNull(),
  previousAnnualPriceNgn: integer('previous_annual_price_ngn').notNull(),
  newAnnualPriceNgn: integer('new_annual_price_ngn').notNull(),
  applyMode: text('apply_mode').notNull().default('new_only'),
  changedBy: text('changed_by').notNull(),
  notes: text('notes'),
  createdAt: text('created_at').notNull(),
});

export const adminSessions = pgTable('admin_sessions', {
  tokenHash: text('token_hash').primaryKey(),
  createdAt: text('created_at').notNull(),
  expiresAt: text('expires_at').notNull(),
  lastSeenAt: text('last_seen_at').notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
});

export const adminActivityLogs = pgTable('admin_activity_logs', {
  id: text('id').primaryKey(),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull(),
  details: text('details').notNull(),
  previousValue: text('previous_value'),
  newValue: text('new_value'),
  performedBy: text('performed_by'),
  metadata: jsonb('metadata').$type<Record<string, any>>(),
  timestamp: text('timestamp').notNull(),
});

export const inAppNotifications = pgTable('in_app_notifications', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  message: text('message').notNull(),
  targetType: text('target_type').notNull().default('all'),
  targetCompanyId: text('target_company_id'),
  targetCompanyName: text('target_company_name'),
  createdBy: text('created_by').notNull(),
  createdAt: text('created_at').notNull(),
});

export const notificationReads = pgTable(
  'notification_reads',
  {
    id: text('id').primaryKey(),
    notificationId: text('notification_id')
      .notNull()
      .references(() => inAppNotifications.id, { onDelete: 'cascade' }),
    companyId: text('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    readAt: text('read_at').notNull(),
  },
  (table) => [uniqueIndex('notification_reads_notif_user_idx').on(table.notificationId, table.userId)]
);

export const notificationDeletions = pgTable(
  'notification_deletions',
  {
    id: text('id').primaryKey(),
    notificationId: text('notification_id')
      .notNull()
      .references(() => inAppNotifications.id, { onDelete: 'cascade' }),
    companyId: text('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    deletedAt: text('deleted_at').notNull(),
  },
  (table) => [uniqueIndex('notification_deletions_notif_user_idx').on(table.notificationId, table.userId)]
);

export const subscriptionPayments = pgTable('subscription_payments', {
  id: text('id').primaryKey(),
  companyId: text('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  companyName: text('company_name').notNull(),
  companyCode: text('company_code').notNull(),
  planName: text('plan_name').notNull().default('STOQWISE PRO'),
  planTier: text('plan_tier').notNull().default('pro'),
  billingCycle: text('billing_cycle').notNull().default('monthly'),
  durationDays: integer('duration_days').notNull().default(30),
  recordedManually: boolean('recorded_manually').notNull().default(false),
  amountNgn: integer('amount_ngn').notNull().default(10000),
  submittedByUserId: text('submitted_by_user_id').notNull(),
  submittedByName: text('submitted_by_name').notNull(),
  bankNameUsed: text('bank_name_used').notNull(),
  accountNameUsed: text('account_name_used').notNull(),
  accountNumberUsed: text('account_number_used').notNull(),
  transferReference: text('transfer_reference'),
  evidenceImage: text('evidence_image').notNull(),
  notes: text('notes'),
  status: text('status').notNull().default('pending'),
  rejectionReason: text('rejection_reason'),
  subscriptionStartAt: text('subscription_start_at'),
  subscriptionEndAt: text('subscription_end_at'),
  referredByReferrerId: text('referred_by_referrer_id'),
  referredByUsername: text('referred_by_username'),
  referredByCode: text('referred_by_code'),
  reviewedAt: text('reviewed_at'),
  createdAt: text('created_at').notNull(),
});

export const referrers = pgTable('referrers', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: 'cascade' }),
  companyId: text('company_id').notNull(),
  stoqwiseUsername: text('stoqwise_username').notNull().unique(),
  fullLegalName: text('full_legal_name').notNull(),
  phoneNumber: text('phone_number').notNull(),
  bankName: text('bank_name').notNull(),
  bankAccountName: text('bank_account_name').notNull(),
  bankAccountNumber: text('bank_account_number').notNull(),
  acceptedTerms: boolean('accepted_terms').notNull().default(true),
  acceptedTermsAt: text('accepted_terms_at').notNull(),
  status: text('status').notNull().default('pending'),
  referralCode: text('referral_code').unique(),
  rejectionReason: text('rejection_reason'),
  reviewedAt: text('reviewed_at'),
  createdAt: text('created_at').notNull(),
});

export const referralCommissions = pgTable('referral_commissions', {
  id: text('id').primaryKey(),
  referrerId: text('referrer_id')
    .notNull()
    .references(() => referrers.id, { onDelete: 'cascade' }),
  referrerLegalName: text('referrer_legal_name').notNull(),
  referrerUsername: text('referrer_username').notNull(),
  referrerPhone: text('referrer_phone').notNull(),
  referrerBankName: text('referrer_bank_name').notNull(),
  referrerBankAccountName: text('referrer_bank_account_name').notNull(),
  referrerBankAccountNumber: text('referrer_bank_account_number').notNull(),
  referredCompanyId: text('referred_company_id').notNull(),
  referredCompanyName: text('referred_company_name').notNull(),
  referredCompanyCode: text('referred_company_code').notNull(),
  paymentTransactionId: text('payment_transaction_id').notNull().unique(),
  paymentAmountNgn: integer('payment_amount_ngn').notNull(),
  paymentDate: text('payment_date').notNull(),
  commissionPercentage: real('commission_percentage').notNull(),
  commissionAmountNgn: integer('commission_amount_ngn').notNull(),
  status: text('status').notNull().default('not_paid'),
  payoutDate: text('payout_date'),
  amountPaidNgn: integer('amount_paid_ngn'),
  paymentReference: text('payment_reference'),
  earnedAt: text('earned_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const companiesRelations = relations(companies, ({ many }) => ({
  users: many(users),
  branches: many(branches),
  departments: many(departments),
  consignments: many(consignments),
  subscriptionPayments: many(subscriptionPayments),
}));

export const usersRelations = relations(users, ({ one }) => ({
  company: one(companies, {
    fields: [users.companyId],
    references: [companies.id],
  }),
}));

// ==========================================
// STOQWISE SMS CENTRE TABLES
// ==========================================

export const smsCompanySettings = pgTable('sms_company_settings', {
  companyId: text('company_id')
    .primaryKey()
    .references(() => companies.id, { onDelete: 'cascade' }),
  smsEnabled: boolean('sms_enabled').notNull().default(false),
  triggerOnRegistration: boolean('trigger_on_registration').notNull().default(true),
  triggerOnDispatch: boolean('trigger_on_dispatch').notNull().default(true),
  triggerOnArrival: boolean('trigger_on_arrival').notNull().default(true),
  triggerOnCollection: boolean('trigger_on_collection').notNull().default(true),
  rateLimitPerMinute: integer('rate_limit_per_minute').notNull().default(10),
  minIntervalSeconds: integer('min_interval_seconds').notNull().default(5),
  maxRetries: integer('max_retries').notNull().default(3),
  testSmsVerifiedAt: text('test_sms_verified_at'),
  updatedByUserId: text('updated_by_user_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const smsGateways = pgTable('sms_gateways', {
  id: text('id').primaryKey(),
  companyId: text('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  branchId: text('branch_id'),
  deviceName: text('device_name').notNull(),
  deviceModel: text('device_model'),
  androidVersion: text('android_version'),
  appVersion: text('app_version'),
  simSlotLabel: text('sim_slot_label'),
  simCarrier: text('sim_carrier'),
  simPhoneNumber: text('sim_phone_number'),
  tokenHash: text('token_hash'),
  pairingCodeHash: text('pairing_code_hash'),
  pairingCodeExpiresAt: text('pairing_code_expires_at'),
  replacesGatewayId: text('replaces_gateway_id'),
  status: text('status').notNull().default('pending_pairing'), // pending_pairing | connected | disconnected | suspended | error | replaced
  smsPermissionGranted: boolean('sms_permission_granted').notNull().default(false),
  simAvailable: boolean('sim_available').notNull().default(false),
  batteryLevel: integer('battery_level'),
  networkType: text('network_type'),
  lastHeartbeatAt: text('last_heartbeat_at'),
  lastSentAt: text('last_sent_at'),
  lastError: text('last_error'),
  suspendedReason: text('suspended_reason'),
  pairedAt: text('paired_at'),
  createdByUserId: text('created_by_user_id').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const smsTemplates = pgTable(
  'sms_templates',
  {
    id: text('id').primaryKey(),
    companyId: text('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    eventType: text('event_type').notNull(), // registration | dispatch | arrival | collection
    templateBody: text('template_body').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    updatedByUserId: text('updated_by_user_id'),
    updatedByName: text('updated_by_name'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [uniqueIndex('sms_templates_company_event_idx').on(table.companyId, table.eventType)]
);

export const smsSenderApplications = pgTable('sms_sender_applications', {
  id: text('id').primaryKey(),
  companyId: text('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  branchId: text('branch_id'),
  scopeType: text('scope_type').notNull().default('company'), // company | branch
  registeredCompanyName: text('registered_company_name').notNull(),
  companyAddress: text('company_address').notNull(),
  contactPersonName: text('contact_person_name').notNull(),
  contactPhone: text('contact_phone').notNull(),
  requestedSenderId: text('requested_sender_id').notNull(),
  supportingDocs: jsonb('supporting_docs')
    .$type<Array<{ name: string; docType: string; sizeBytes?: number; uploadedAt: string }>>()
    .notNull()
    .default([]),
  status: text('status').notNull().default('not_submitted'), // not_submitted | awaiting_information | submitted | under_review | approved | rejected | suspended
  rejectionReason: text('rejection_reason'),
  adminNotes: text('admin_notes'),
  submittedByUserId: text('submitted_by_user_id'),
  submittedAt: text('submitted_at'),
  reviewedAt: text('reviewed_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const smsMessages = pgTable('sms_messages', {
  id: text('id').primaryKey(),
  companyId: text('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  branchId: text('branch_id'),
  branchName: text('branch_name'),
  consignmentId: text('consignment_id'),
  waybillNumber: text('waybill_number').notNull(),
  eventType: text('event_type').notNull(), // registration | dispatch | arrival | collection | test | bulk_arrival
  idempotencyKey: text('idempotency_key').notNull().unique(),
  recipientName: text('recipient_name').notNull().default(''),
  recipientPhone: text('recipient_phone').notNull().default(''),
  renderedContent: text('rendered_content').notNull(),
  branchAddressUsed: text('branch_address_used'),
  estimatedSegments: integer('estimated_segments').notNull().default(1),
  status: text('status').notNull().default('queued'), // queued | submitted | sent | delivered | failed | unknown | skipped_invalid_phone
  deliveryProvider: text('delivery_provider').notNull().default('stoqwise_gateway'), // stoqwise_gateway | android_gateway
  gatewayId: text('gateway_id'),
  gatewayDeviceName: text('gateway_device_name'),
  providerDeviceId: text('provider_device_id'),
  providerBatchId: text('provider_batch_id'),
  providerMessageId: text('provider_message_id'),
  providerResponseMeta: jsonb('provider_response_meta').$type<Record<string, any>>(),
  attemptCount: integer('attempt_count').notNull().default(0),
  maxRetries: integer('max_retries').notNull().default(3),
  leaseExpiresAt: text('lease_expires_at'),
  nextAttemptAt: text('next_attempt_at'),
  failureReason: text('failure_reason'),
  isTest: boolean('is_test').notNull().default(false),
  submittedAt: text('submitted_at'),
  sentAt: text('sent_at'),
  deliveredAt: text('delivered_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const smsAttempts = pgTable('sms_attempts', {
  id: text('id').primaryKey(),
  messageId: text('message_id')
    .notNull()
    .references(() => smsMessages.id, { onDelete: 'cascade' }),
  companyId: text('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  gatewayId: text('gateway_id'),
  gatewayDeviceName: text('gateway_device_name'),
  attemptNumber: integer('attempt_number').notNull(),
  triggerSource: text('trigger_source').notNull().default('automatic'), // automatic | retry_backoff | manual_retry | test | bulk_arrival | stoqwise_gateway_webhook | stoqwise_gateway_queue
  status: text('status').notNull(), // submitted | sent | delivered | failed | unknown | timeout
  errorCode: text('error_code'),
  errorMessage: text('error_message'),
  carrierReportRaw: text('carrier_report_raw'),
  createdAt: text('created_at').notNull(),
  completedAt: text('completed_at'),
});

export const textbeeConnections = pgTable('textbee_connections', {
  companyId: text('company_id')
    .primaryKey()
    .references(() => companies.id, { onDelete: 'cascade' }),
  apiKeyEncrypted: text('api_key_encrypted'),
  apiKeyMasked: text('api_key_masked'),
  connectionStatus: text('connection_status').notNull().default('disconnected'), // disconnected | connected | error
  selectedDeviceId: text('selected_device_id'),
  selectedDeviceName: text('selected_device_name'),
  simSlotIndex: integer('sim_slot_index'),
  devicesSnapshot: jsonb('devices_snapshot')
    .$type<
      Array<{
        id: string;
        name: string;
        brand?: string;
        manufacturer?: string;
        model?: string;
        enabled: boolean;
        isDefault: boolean;
        online: boolean;
        statusLabel: string;
        appVersion?: string;
        lastHeartbeatAt?: string;
      }>
    >()
    .notNull()
    .default([]),
  statsSnapshot: jsonb('stats_snapshot').$type<{
    totalSentSMSCount?: number;
    totalReceivedSMSCount?: number;
    totalDeviceCount?: number;
    totalApiKeyCount?: number;
    dailyLimit?: number | null;
    monthlyLimit?: number | null;
    fetchedAt?: string;
  } | null>(),
  webhookSecretEncrypted: text('webhook_secret_encrypted'),
  textbeeWebhookId: text('textbee_webhook_id'),
  webhookRegisteredUrl: text('webhook_registered_url'),
  webhookAutoRegistered: boolean('webhook_auto_registered').notNull().default(false),
  lastSyncedAt: text('last_synced_at'),
  lastError: text('last_error'),
  connectedAt: text('connected_at'),
  disconnectedAt: text('disconnected_at'),
  updatedByUserId: text('updated_by_user_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const textbeeWebhookLogs = pgTable('textbee_webhook_logs', {
  id: text('id').primaryKey(),
  companyId: text('company_id'),
  eventId: text('event_id'),
  idempotencyKey: text('idempotency_key'),
  eventType: text('event_type').notNull().default('UNKNOWN'),
  signatureValid: boolean('signature_valid').notNull().default(false),
  processingStatus: text('processing_status').notNull(), // processed | duplicate_ignored | rejected_signature | rejected_timestamp | unmatched_message | error
  textbeeBatchId: text('textbee_batch_id'),
  textbeeMessageId: text('textbee_message_id'),
  matchedSmsMessageId: text('matched_sms_message_id'),
  recipientMasked: text('recipient_masked'),
  errorMessage: text('error_message'),
  payloadSummary: jsonb('payload_summary').$type<Record<string, any>>(),
  receivedAt: text('received_at').notNull(),
});

// ==========================================
// STOQWISE SMS GATEWAY PLATFORM TABLES
// ==========================================

export const gwUsers = pgTable('gw_users', {
  id: text('id').primaryKey(),
  firebaseUid: text('firebase_uid').notNull().unique(),
  email: text('email').notNull().unique(),
  fullName: text('full_name').notNull(),
  emailVerified: boolean('email_verified').notNull().default(false),
  role: text('role').notNull().default('user'), // user | admin
  status: text('status').notNull().default('active'), // active | suspended
  rateLimitPerMinute: integer('rate_limit_per_minute').notNull().default(30),
  dailySmsLimit: integer('daily_sms_limit').notNull().default(500),
  maxDevices: integer('max_devices').notNull().default(5),
  webhookMaxRetries: integer('webhook_max_retries').notNull().default(4),
  lastLoginAt: text('last_login_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const gwDevices = pgTable('gw_devices', {
  id: text('id').primaryKey(),
  accountId: text('account_id')
    .notNull()
    .references(() => gwUsers.id, { onDelete: 'cascade' }),
  deviceName: text('device_name').notNull(),
  hardwareFingerprint: text('hardware_fingerprint'),
  deviceTokenHash: text('device_token_hash').notNull(),
  deviceModel: text('device_model'),
  manufacturer: text('manufacturer'),
  androidVersion: text('android_version'),
  appVersion: text('app_version'),
  simSlots: jsonb('sim_slots')
    .$type<
      Array<{
        slotIndex: number;
        subscriptionId?: number;
        carrierName?: string;
        displayName?: string;
        phoneNumber?: string;
        isDefault?: boolean;
      }>
    >()
    .notNull()
    .default([]),
  selectedSimSlot: integer('selected_sim_slot').notNull().default(0),
  status: text('status').notNull().default('online'), // online | offline | paused | disconnected
  isDefault: boolean('is_default').notNull().default(false),
  smsPermissionGranted: boolean('sms_permission_granted').notNull().default(false),
  phonePermissionGranted: boolean('phone_permission_granted').notNull().default(false),
  batteryOptimizationIgnored: boolean('battery_optimization_ignored').notNull().default(false),
  batteryLevel: integer('battery_level'),
  networkType: text('network_type'),
  lastHeartbeatAt: text('last_heartbeat_at'),
  lastSentAt: text('last_sent_at'),
  lastError: text('last_error'),
  pairedAt: text('paired_at').notNull(),
  disconnectedAt: text('disconnected_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const gwPairingSessions = pgTable('gw_pairing_sessions', {
  id: text('id').primaryKey(),
  accountId: text('account_id')
    .notNull()
    .references(() => gwUsers.id, { onDelete: 'cascade' }),
  deviceNameHint: text('device_name_hint'),
  pairingCodeHash: text('pairing_code_hash').notNull().unique(),
  pairingCodeHint: text('pairing_code_hint').notNull(),
  status: text('status').notNull().default('pending'), // pending | consumed | expired | cancelled
  consumedDeviceId: text('consumed_device_id'),
  expiresAt: text('expires_at').notNull(),
  consumedAt: text('consumed_at'),
  createdAt: text('created_at').notNull(),
});

export const gwApiKeys = pgTable('gw_api_keys', {
  id: text('id').primaryKey(),
  accountId: text('account_id')
    .notNull()
    .references(() => gwUsers.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  keyHash: text('key_hash').notNull().unique(),
  keyPrefix: text('key_prefix').notNull(),
  scopes: jsonb('scopes')
    .$type<string[]>()
    .notNull()
    .default(['sms:send', 'sms:read', 'devices:read', 'usage:read', 'webhooks:manage']),
  rateLimitPerMinute: integer('rate_limit_per_minute'),
  isActive: boolean('is_active').notNull().default(true),
  lastUsedAt: text('last_used_at'),
  revokedAt: text('revoked_at'),
  createdAt: text('created_at').notNull(),
});

export const gwMessages = pgTable(
  'gw_messages',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id')
      .notNull()
      .references(() => gwUsers.id, { onDelete: 'cascade' }),
    apiKeyId: text('api_key_id'),
    deviceId: text('device_id'),
    deviceName: text('device_name'),
    requestedDeviceId: text('requested_device_id'),
    simSlotUsed: text('sim_slot_used'),
    simCarrier: text('sim_carrier'),
    recipient: text('recipient').notNull(),
    message: text('message').notNull(),
    segments: integer('segments').notNull().default(1),
    idempotencyKey: text('idempotency_key').notNull(),
    status: text('status').notNull().default('queued'), // queued | processing | sent | delivered | failed | unknown
    deliveryConfirmed: boolean('delivery_confirmed').notNull().default(false),
    deliveredAt: text('delivered_at'),
    attemptCount: integer('attempt_count').notNull().default(0),
    maxRetries: integer('max_retries').notNull().default(3),
    leaseExpiresAt: text('lease_expires_at'),
    nextAttemptAt: text('next_attempt_at'),
    failureReason: text('failure_reason'),
    sourceApp: text('source_app').notNull().default('api'), // dashboard | api | stoqwise
    externalReference: text('external_reference'),
    submittedAt: text('submitted_at').notNull(),
    sentAt: text('sent_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [uniqueIndex('gw_messages_account_idempotency_idx').on(table.accountId, table.idempotencyKey)]
);

export const gwMessageAttempts = pgTable('gw_message_attempts', {
  id: text('id').primaryKey(),
  messageId: text('message_id')
    .notNull()
    .references(() => gwMessages.id, { onDelete: 'cascade' }),
  accountId: text('account_id')
    .notNull()
    .references(() => gwUsers.id, { onDelete: 'cascade' }),
  deviceId: text('device_id'),
  deviceName: text('device_name'),
  attemptNumber: integer('attempt_number').notNull(),
  status: text('status').notNull(), // processing | sent | delivered | failed | unknown | timeout
  errorCode: text('error_code'),
  errorMessage: text('error_message'),
  carrierHandoffRaw: text('carrier_handoff_raw'),
  createdAt: text('created_at').notNull(),
  completedAt: text('completed_at'),
});

export const gwUsageDaily = pgTable(
  'gw_usage_daily',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id')
      .notNull()
      .references(() => gwUsers.id, { onDelete: 'cascade' }),
    dateKey: text('date_key').notNull(), // YYYY-MM-DD UTC
    submittedCount: integer('submitted_count').notNull().default(0),
    sentCount: integer('sent_count').notNull().default(0),
    failedCount: integer('failed_count').notNull().default(0),
    segmentsCount: integer('segments_count').notNull().default(0),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [uniqueIndex('gw_usage_daily_account_date_idx').on(table.accountId, table.dateKey)]
);

export const gwWebhooks = pgTable('gw_webhooks', {
  id: text('id').primaryKey(),
  accountId: text('account_id')
    .notNull()
    .references(() => gwUsers.id, { onDelete: 'cascade' }),
  url: text('url').notNull(),
  signingSecretEncrypted: text('signing_secret_encrypted').notNull(),
  secretPrefix: text('secret_prefix').notNull(),
  events: jsonb('events')
    .$type<string[]>()
    .notNull()
    .default([
      'message.queued',
      'message.processing',
      'message.sent',
      'message.failed',
      'device.connected',
      'device.disconnected',
    ]),
  isActive: boolean('is_active').notNull().default(true),
  lastTriggeredAt: text('last_triggered_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const gwWebhookDeliveries = pgTable('gw_webhook_deliveries', {
  id: text('id').primaryKey(),
  webhookId: text('webhook_id')
    .notNull()
    .references(() => gwWebhooks.id, { onDelete: 'cascade' }),
  accountId: text('account_id')
    .notNull()
    .references(() => gwUsers.id, { onDelete: 'cascade' }),
  eventId: text('event_id').notNull(),
  eventType: text('event_type').notNull(),
  payloadJson: jsonb('payload_json').$type<Record<string, any>>().notNull(),
  status: text('status').notNull().default('pending'), // pending | delivered | failed
  attemptCount: integer('attempt_count').notNull().default(0),
  maxAttempts: integer('max_attempts').notNull().default(4),
  nextRetryAt: text('next_retry_at'),
  responseStatus: integer('response_status'),
  responseBody: text('response_body'),
  errorMessage: text('error_message'),
  createdAt: text('created_at').notNull(),
  deliveredAt: text('delivered_at'),
});

export const gwAuditLogs = pgTable('gw_audit_logs', {
  id: text('id').primaryKey(),
  accountId: text('account_id')
    .notNull()
    .references(() => gwUsers.id, { onDelete: 'cascade' }),
  actorType: text('actor_type').notNull(), // user | api_key | device | admin | system
  actorLabel: text('actor_label').notNull(),
  action: text('action').notNull(),
  targetType: text('target_type').notNull(),
  targetId: text('target_id').notNull(),
  details: text('details').notNull(),
  createdAt: text('created_at').notNull(),
});

export const gwAppReleases = pgTable('gw_app_releases', {
  id: text('id').primaryKey(),
  packageId: text('package_id').notNull().default('com.stoqwise.smsgateway'),
  versionName: text('version_name').notNull(),
  versionCode: integer('version_code').notNull(),
  apkFileName: text('apk_file_name'),
  apkStoragePath: text('apk_storage_path'),
  apkSizeBytes: integer('apk_size_bytes'),
  apkSha256: text('apk_sha256'),
  signingCertSha256: text('signing_cert_sha256'),
  signatureVerified: boolean('signature_verified').notNull().default(false),
  releaseNotes: text('release_notes'),
  buildSource: text('build_source').notNull().default('ci_github_actions'),
  isActive: boolean('is_active').notNull().default(false),
  publishedAt: text('published_at').notNull(),
  createdAt: text('created_at').notNull(),
});

export const stoqwiseGatewayConnections = pgTable('stoqwise_gateway_connections', {
  companyId: text('company_id')
    .primaryKey()
    .references(() => companies.id, { onDelete: 'cascade' }),
  apiKeyEncrypted: text('api_key_encrypted'),
  apiKeyMasked: text('api_key_masked'),
  connectionStatus: text('connection_status').notNull().default('disconnected'), // disconnected | connected | error
  selectedDeviceId: text('selected_device_id'),
  selectedDeviceName: text('selected_device_name'),
  devicesSnapshot: jsonb('devices_snapshot')
    .$type<
      Array<{
        id: string;
        name: string;
        model?: string;
        status: string;
        isDefault: boolean;
        online: boolean;
        smsPermissionGranted: boolean;
        simAvailable: boolean;
        batteryLevel?: number;
        appVersion?: string;
        lastHeartbeatAt?: string;
      }>
    >()
    .notNull()
    .default([]),
  webhookId: text('webhook_id'),
  webhookSecretEncrypted: text('webhook_secret_encrypted'),
  webhookRegisteredUrl: text('webhook_registered_url'),
  webhookAutoRegistered: boolean('webhook_auto_registered').notNull().default(false),
  lastSyncedAt: text('last_synced_at'),
  lastError: text('last_error'),
  connectedAt: text('connected_at'),
  disconnectedAt: text('disconnected_at'),
  updatedByUserId: text('updated_by_user_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

// ==========================================
// STOQWISE–AUTOMATE (LLAMALAB AUTOMATE) TABLES
// ==========================================

export const automateDevices = pgTable('automate_devices', {
  id: text('id').primaryKey(),
  companyId: text('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  branchId: text('branch_id'),
  deviceName: text('device_name').notNull(),
  deviceModel: text('device_model'),
  androidVersion: text('android_version'),
  simCarrier: text('sim_carrier'),
  simSlot: text('sim_slot'),
  tokenHash: text('token_hash').unique(),
  tokenPrefix: text('token_prefix'),
  status: text('status').notNull().default('pending_auth'), // pending_auth | connected | disconnected | revoked
  permissionsConfirmed: boolean('permissions_confirmed').notNull().default(false),
  batteryLevel: integer('battery_level'),
  networkType: text('network_type'),
  lastPolledAt: text('last_polled_at'),
  lastAuthenticatedAt: text('last_authenticated_at'),
  lastSentAt: text('last_sent_at'),
  lastError: text('last_error'),
  disconnectedAt: text('disconnected_at'),
  createdByUserId: text('created_by_user_id').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const automateJobs = pgTable('automate_jobs', {
  id: text('id').primaryKey(),
  companyId: text('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  branchId: text('branch_id'),
  branchName: text('branch_name'),
  deviceId: text('device_id'),
  deviceName: text('device_name'),
  consignmentId: text('consignment_id'),
  waybillNumber: text('waybill_number').notNull(),
  eventType: text('event_type').notNull(), // registration | dispatch | arrival | collection | test
  idempotencyKey: text('idempotency_key').notNull().unique(),
  recipientName: text('recipient_name').notNull().default(''),
  recipientPhone: text('recipient_phone').notNull().default(''),
  message: text('message').notNull(),
  status: text('status').notNull().default('PENDING'), // PENDING | PROCESSING | SENT | FAILED | RETRYING
  deliveryConfirmed: boolean('delivery_confirmed').notNull().default(false),
  deliveryStatus: text('delivery_status').notNull().default('not_confirmed'), // not_confirmed | submitted_to_network | delivered_to_handset | failed
  attemptCount: integer('attempt_count').notNull().default(0),
  maxRetries: integer('max_retries').notNull().default(3),
  leaseToken: text('lease_token'),
  leaseExpiresAt: text('lease_expires_at'),
  nextAttemptAt: text('next_attempt_at'),
  failureReason: text('failure_reason'),
  failureCode: text('failure_code'),
  isTest: boolean('is_test').notNull().default(false),
  processingStartedAt: text('processing_started_at'),
  sentAt: text('sent_at'),
  deliveredAt: text('delivered_at'),
  failedAt: text('failed_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const automateJobAttempts = pgTable('automate_job_attempts', {
  id: text('id').primaryKey(),
  jobId: text('job_id')
    .notNull()
    .references(() => automateJobs.id, { onDelete: 'cascade' }),
  companyId: text('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  deviceId: text('device_id'),
  deviceName: text('device_name'),
  attemptNumber: integer('attempt_number').notNull(),
  triggerSource: text('trigger_source').notNull().default('automatic'), // automatic | auto_retry | manual_retry | test | lease_recovery
  status: text('status').notNull(), // PROCESSING | SENT | DELIVERED | FAILED | TIMEOUT
  errorCode: text('error_code'),
  errorMessage: text('error_message'),
  carrierReport: text('carrier_report'),
  createdAt: text('created_at').notNull(),
  completedAt: text('completed_at'),
});

export const automateFlowTemplates = pgTable('automate_flow_templates', {
  id: text('id').primaryKey(),
  fileName: text('file_name').notNull(),
  mimeType: text('mime_type').notNull().default('application/octet-stream'),
  sizeBytes: integer('size_bytes').notNull(),
  sha256: text('sha256').notNull(),
  contentBase64: text('content_base64').notNull(),
  notes: text('notes'),
  uploadedByUserId: text('uploaded_by_user_id'),
  uploadedByName: text('uploaded_by_name'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

// ==========================================
// FREE ANDROID SMS GATEWAY (sms-gate.app) TABLES
// ==========================================

export const smsGatewayConfigs = pgTable('sms_gateway_configs', {
  companyId: text('company_id')
    .primaryKey()
    .references(() => companies.id, { onDelete: 'cascade' }),
  username: text('username'),
  passwordEncrypted: text('password_encrypted'),
  passwordMasked: text('password_masked'),
  autoSmsEnabled: boolean('auto_sms_enabled').notNull().default(false),
  webhookSecret: text('webhook_secret'),
  webhookSentId: text('webhook_sent_id'),
  webhookFailedId: text('webhook_failed_id'),
  webhookDeliveredId: text('webhook_delivered_id'),
  webhookRegisteredUrl: text('webhook_registered_url'),
  connectionStatus: text('connection_status').notNull().default('disconnected'), // disconnected | connected | error
  ownerTestPhone: text('owner_test_phone'),
  lastConnectedAt: text('last_connected_at'),
  lastWebhookAt: text('last_webhook_at'),
  lastError: text('last_error'),
  updatedByUserId: text('updated_by_user_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const smsGatewayLogs = pgTable('sms_gateway_logs', {
  id: text('id').primaryKey(),
  companyId: text('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  branchId: text('branch_id'),
  branchName: text('branch_name'),
  consignmentId: text('consignment_id'),
  waybillNumber: text('waybill_number').notNull(),
  eventType: text('event_type').notNull(), // arrival | test
  idempotencyKey: text('idempotency_key').notNull().unique(),
  recipientName: text('recipient_name').notNull().default(''),
  recipientPhone: text('recipient_phone').notNull().default(''),
  messageBody: text('message_body').notNull(),
  gatewayMessageId: text('gateway_message_id'),
  status: text('status').notNull().default('PENDING'), // PENDING | SENT | DELIVERED | FAILED | CANCELLED | SKIPPED
  errorMessage: text('error_message'),
  attemptCount: integer('attempt_count').notNull().default(1),
  isTest: boolean('is_test').notNull().default(false),
  sentAt: text('sent_at'),
  deliveredAt: text('delivered_at'),
  failedAt: text('failed_at'),
  cancelledAt: text('cancelled_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

// ==========================================
// STOQWISE AI ASSISTANT (PROVIDER-MODULAR)
// ==========================================

export const aiConversations = pgTable('ai_conversations', {
  id: text('id').primaryKey(),
  companyId: text('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  title: text('title').notNull().default('New Conversation'),
  provider: text('provider').notNull().default('gemini'),
  model: text('model').notNull().default('gemini-helium'),
  lastInteractionId: text('last_interaction_id'),
  messageCount: integer('message_count').notNull().default(0),
  lastMessagePreview: text('last_message_preview'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const aiMessages = pgTable('ai_messages', {
  id: text('id').primaryKey(),
  conversationId: text('conversation_id')
    .notNull()
    .references(() => aiConversations.id, { onDelete: 'cascade' }),
  companyId: text('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  role: text('role').notNull(), // user | assistant
  content: text('content').notNull(),
  attachmentsJson: text('attachments_json'),
  sourcesJson: text('sources_json'),
  interactionId: text('interaction_id'),
  provider: text('provider'),
  model: text('model'),
  inputTokens: integer('input_tokens'),
  outputTokens: integer('output_tokens'),
  latencyMs: integer('latency_ms'),
  usedWebSearch: boolean('used_web_search').notNull().default(false),
  createdAt: text('created_at').notNull(),
});

export const aiUsageLogs = pgTable('ai_usage_logs', {
  id: text('id').primaryKey(),
  companyId: text('company_id')
    .notNull()
    .references(() => companies.id, { onDelete: 'cascade' }),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  conversationId: text('conversation_id'),
  provider: text('provider').notNull(),
  model: text('model').notNull(),
  feature: text('feature').notNull(), // chat | transcribe | tts
  inputChars: integer('input_chars').notNull().default(0),
  outputChars: integer('output_chars').notNull().default(0),
  inputTokens: integer('input_tokens'),
  outputTokens: integer('output_tokens'),
  attachmentCount: integer('attachment_count').notNull().default(0),
  usedWebSearch: boolean('used_web_search').notNull().default(false),
  status: text('status').notNull(), // success | error | rate_limited
  latencyMs: integer('latency_ms').notNull().default(0),
  errorCode: text('error_code'),
  createdAt: text('created_at').notNull(),
});


