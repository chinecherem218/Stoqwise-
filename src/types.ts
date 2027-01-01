export const NIGERIAN_STATES = [
  'Abia',
  'Adamawa',
  'Akwa Ibom',
  'Anambra',
  'Bauchi',
  'Bayelsa',
  'Benue',
  'Borno',
  'Cross River',
  'Delta',
  'Ebonyi',
  'Edo',
  'Ekiti',
  'Enugu',
  'FCT Abuja',
  'Gombe',
  'Imo',
  'Jigawa',
  'Kaduna',
  'Kano',
  'Katsina',
  'Kebbi',
  'Kogi',
  'Kwara',
  'Lagos',
  'Nasarawa',
  'Niger',
  'Ogun',
  'Ondo',
  'Osun',
  'Oyo',
  'Plateau',
  'Rivers',
  'Sokoto',
  'Taraba',
  'Yobe',
  'Zamfara',
] as const;

export type NigerianState = (typeof NIGERIAN_STATES)[number];

export type UserRole = 'admin' | 'manager' | 'storekeeper' | 'clerk' | 'auditor';

export interface UserPermissions {
  canRegister: boolean;
  canEdit: boolean;
  canCollect: boolean;
  canViewReports: boolean;
  canAccessAllBranches: boolean;
  canManageEmployees: boolean;
  canManageSettings: boolean;
}

export interface User {
  id: string;
  companyId: string;
  fullName: string;
  username?: string;
  email: string;
  emailVerified?: boolean;
  role: UserRole;
  departmentId?: string;
  branchId?: string;
  preferredBranchId?: string | null;
  permissions: UserPermissions;
  status: 'active' | 'inactive';
  createdAt: string;
  lastLoginAt?: string;
}

export type SubscriptionStatus = 'trial' | 'active' | 'expired' | 'suspended';
export type SubscriptionTier = 'pro' | 'business';
export type BillingCycle = 'monthly' | 'annual';
export type PricingApplyMode = 'new_only' | 'next_renewal';
export type TrialApplyScope = 'new_only' | 'existing_trial';

export interface StoqwisePlanDefinition {
  id: SubscriptionTier;
  label: string;
  shortLabel: string;
  defaultMonthlyPriceNgn: number;
  defaultAnnualPriceNgn: number;
  maxBranches: number;
  maxWorkers: number;
  tagline: string;
}

export const STOQWISE_PLAN_CONFIG: Record<SubscriptionTier, StoqwisePlanDefinition> = {
  pro: {
    id: 'pro',
    label: 'STOQWISE PRO',
    shortLabel: 'PRO',
    defaultMonthlyPriceNgn: 10000,
    defaultAnnualPriceNgn: 100000,
    maxBranches: 2,
    maxWorkers: 3,
    tagline: 'For growing dispatch offices with up to 2 branches and 3 staff accounts.',
  },
  business: {
    id: 'business',
    label: 'STOQWISE BUSINESS',
    shortLabel: 'BUSINESS',
    defaultMonthlyPriceNgn: 15000,
    defaultAnnualPriceNgn: 150000,
    maxBranches: 4,
    maxWorkers: 6,
    tagline: 'Includes all STOQWISE PRO features with double the branch and worker limits.',
  },
};

export function normalizeSubscriptionTier(raw?: string | null): SubscriptionTier {
  return String(raw || '').toLowerCase() === 'business' ? 'business' : 'pro';
}

export interface Company {
  id: string;
  name: string;
  code?: string; // Permanent Unique Company Code e.g. "PEX-NG"
  profile?: string;
  contactEmail: string;
  contactPhone: string;
  address: string;
  state: string;
  cacNumber?: string;
  subscriptionStatus?: SubscriptionStatus;
  trialStartsAt?: string;
  trialEndsAt?: string;
  subscriptionStartsAt?: string;
  subscriptionEndsAt?: string;
  subscriptionPlanType?: 'trial' | BillingCycle | null;
  subscriptionTier?: SubscriptionTier;
  lockedMonthlyPriceNgn?: number | null;
  lockedAnnualPriceNgn?: number | null;
  isSuspended?: boolean;
  suspendedAt?: string;
  suspendedReason?: string;
  referredByUserId?: string;
  referredByReferrerId?: string;
  referredByCode?: string;
  referredByUsername?: string;
  aiScannerEnabled?: boolean;
  customerTrackingEnabled?: boolean;
  createdAt: string;
}

export interface CompanySubscriptionInfo {
  effectiveStatus: SubscriptionStatus;
  planName: string;
  subscriptionTier: SubscriptionTier;
  subscriptionPlanType?: 'trial' | BillingCycle | null;
  maxBranches: number;
  maxWorkers: number;
  proPriceNgn: number;
  annualPriceNgn: number;
  businessPriceNgn: number;
  businessAnnualPriceNgn: number;
  renewalMonthlyPriceNgn: number;
  renewalAnnualPriceNgn: number;
  lockedMonthlyPriceNgn?: number | null;
  lockedAnnualPriceNgn?: number | null;
  trialDays: number;
  daysRemaining: number;
  hasFullAccess: boolean;
  isReadOnlyExpired: boolean;
  isSuspended: boolean;
  suspendedReason?: string;
  trialStartsAt?: string;
  trialEndsAt?: string;
  subscriptionStartsAt?: string;
  subscriptionEndsAt?: string;
}

export interface PaymentReceivingDetails {
  bankName: string;
  accountName: string;
  accountNumber: string;
  proPriceNgn: number;
  annualPriceNgn: number;
  businessPriceNgn: number;
  businessAnnualPriceNgn: number;
  trialDays: number;
  commissionPercentage?: number;
}

export interface PricingHistoryRecord {
  id: string;
  previousMonthlyPriceNgn: number;
  newMonthlyPriceNgn: number;
  previousAnnualPriceNgn: number;
  newAnnualPriceNgn: number;
  applyMode: PricingApplyMode;
  changedBy: string;
  notes?: string | null;
  createdAt: string;
}

export type PaymentStatus = 'pending' | 'approved' | 'rejected';

export interface SubscriptionPayment {
  id: string;
  companyId: string;
  companyName: string;
  companyCode: string;
  planName: string;
  planTier?: SubscriptionTier;
  billingCycle?: BillingCycle;
  durationDays?: number;
  recordedManually?: boolean;
  amountNgn: number;
  submittedByUserId: string;
  submittedByName: string;
  bankNameUsed: string;
  accountNameUsed: string;
  accountNumberUsed: string;
  transferReference?: string;
  evidenceImage: string;
  notes?: string;
  status: PaymentStatus;
  rejectionReason?: string;
  subscriptionStartAt?: string;
  subscriptionEndAt?: string;
  referredByReferrerId?: string;
  referredByUsername?: string;
  referredByCode?: string;
  reviewedAt?: string;
  createdAt: string;
}

export type ReferrerStatus = 'pending' | 'approved' | 'rejected';

export interface Referrer {
  id: string;
  userId: string;
  companyId: string;
  stoqwiseUsername: string;
  fullLegalName: string;
  phoneNumber: string;
  bankName: string;
  bankAccountName: string;
  bankAccountNumber: string;
  acceptedTerms: boolean;
  acceptedTermsAt: string;
  status: ReferrerStatus;
  referralCode?: string;
  rejectionReason?: string;
  reviewedAt?: string;
  createdAt: string;
}

export type CommissionStatus = 'not_paid' | 'paid';

export interface ReferralCommission {
  id: string;
  referrerId: string;
  referrerLegalName: string;
  referrerUsername: string;
  referrerPhone: string;
  referrerBankName: string;
  referrerBankAccountName: string;
  referrerBankAccountNumber: string;
  referredCompanyId: string;
  referredCompanyName: string;
  referredCompanyCode: string;
  paymentTransactionId: string;
  paymentAmountNgn: number;
  paymentDate: string;
  commissionPercentage: number;
  commissionAmountNgn: number;
  status: CommissionStatus;
  payoutDate?: string;
  amountPaidNgn?: number;
  paymentReference?: string;
  earnedAt: string;
  updatedAt: string;
}

export interface AdminActivityLog {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
  previousValue?: string | null;
  newValue?: string | null;
  performedBy?: string | null;
  metadata?: Record<string, any>;
  timestamp: string;
}

export interface InAppNotification {
  id: string;
  title: string;
  message: string;
  targetType: 'all' | 'company';
  targetCompanyId?: string | null;
  targetCompanyName?: string | null;
  createdBy: string;
  createdAt: string;
  isRead?: boolean;
  readAt?: string | null;
  readCount?: number;
}

export interface Department {
  id: string;
  companyId: string;
  name: string;
  description: string;
  status: 'active' | 'inactive';
  createdAt: string;
}

export interface Branch {
  id: string;
  companyId: string;
  name: string;
  code: string;
  address: string;
  state: string;
  phone: string;
  isHeadquarters?: boolean;
  status: 'active' | 'inactive';
  createdAt: string;
}

export interface Driver {
  id: string;
  companyId: string;
  fullName: string;
  phoneNumber: string;
  motorNumber?: string;
  licenseNumber?: string;
  notes?: string;
  createdAt: string;
}

export interface Vehicle {
  id: string;
  companyId: string;
  vehicleNumber: string;
  vehicleType: string;
  driverId?: string;
  notes?: string;
  createdAt: string;
}

export type ParcelStatus = 
  | 'customer_registered'
  | 'dispatched'
  | 'received' 
  | 'in_storage' 
  | 'partially_collected' 
  | 'collected' 
  | 'damaged' 
  | 'incomplete';

export interface Consignment {
  id: string;
  companyId: string;
  companyCode?: string;
  code: string; // 1 parcel = 5 numeric digits (e.g. 58321); >1 parcel = 6 chars (5 digits + 1 letter, e.g. 5832A1)
  fromCity?: string; // Optional origin city e.g. "Aba", "Onitsha", "Lagos"
  toCity?: string;   // Optional destination city e.g. "Lagos", "Kano", "Abuja"
  senderName?: string;
  senderPhone?: string;
  receiverName?: string;
  receiverPhone?: string;
  driverId?: string;
  driverName?: string;
  driverPhone?: string;
  vehicleId?: string;
  vehicleNumber?: string;
  branchId: string; // Current handling/origin branch
  originBranchId?: string;
  destinationBranchId?: string;
  departmentId?: string;
  registeredByUserId: string;
  registeredByName: string;
  isCustomerInitiated?: boolean;
  parcelCount: number;
  collectedCount: number;
  remainingCount: number;
  status: ParcelStatus;
  storageLocation: string; // e.g. Shelf A-3, Rack 2, Zone B (assigned upon physical arrival)
  description: string;
  photos: string[]; // Base64 or image URLs from camera/gallery
  isDamaged: boolean;
  damageNotes?: string;
  damagePhotos: string[];
  dispatchedAt?: string;
  arrivalConfirmedAt?: string;
  verifiedByUserId?: string;
  verifiedByName?: string;
  receivedByUserId?: string;
  receivedByName?: string;
  receivedAt: string;
  // Optional payment details
  waybillPaymentStatus?: 'paid' | 'not_paid';
  waybillPrice?: number;
  waybillPaidAt?: string;
  storekeepingPaymentStatus?: 'paid' | 'not_paid';
  storekeepingPrice?: number;
  storekeepingPaidAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CollectionRecord {
  id: string;
  companyId: string;
  consignmentId: string;
  consignmentCode: string;
  quantityCollected: number;
  remainingAfter: number;
  collectorName?: string;
  collectorPhone?: string;
  collectorIdType?: string;
  notes?: string;
  waybillAmountPaid?: number;
  storekeepingAmountPaid?: number;
  paymentRecordedAt?: string;
  collectedByUserId: string;
  collectedByName: string;
  branchId: string;
  timestamp: string;
}

export interface DamageReport {
  id: string;
  companyId: string;
  consignmentId: string;
  consignmentCode: string;
  description: string;
  severity: 'minor' | 'moderate' | 'severe';
  photos: string[];
  reportedByUserId: string;
  reportedByName: string;
  branchId: string;
  timestamp: string;
}

export interface MissingParcelReport {
  id: string;
  companyId: string;
  branchId: string;
  consignmentCode: string;
  reportedByUserId: string;
  reportedByName: string;
  reportedAt: string;
  missingCount: number;
  lastKnownLocation: string;
  investigationStatus: 'investigating' | 'found' | 'compensated' | 'closed';
  notes: string;
}

export interface AuditLog {
  id: string;
  companyId: string;
  userId: string;
  userName: string;
  action: string;
  entityType: string;
  entityId: string;
  previousValue?: string;
  newValue?: string;
  details?: string;
  timestamp: string;
}

export interface DailySummary {
  id: string;
  companyId: string;
  date: string;
  consignmentsReceived: number;
  parcelsReceived: number;
  parcelsCollected: number;
  damagedParcels: number;
  parcelsRemaining: number;
  discrepanciesNote?: string;
  generatedAt: string;
}

export interface SyncOperation {
  id: string;
  clientOpId: string;
  opType: 'create_consignment' | 'record_collection' | 'record_damage' | 'update_consignment' | 'delete_consignment';
  payload: any;
  timestamp: string;
  status: 'pending' | 'syncing' | 'failed' | 'conflict';
  error?: string;
}

export type PolicyDocumentType = 'terms_of_service' | 'privacy_policy';

export interface PolicyAcceptanceRecord {
  id: string;
  userId: string;
  companyId: string;
  documentType: PolicyDocumentType;
  documentName: string;
  version: string;
  acceptedAt: string;
  ipAddress?: string;
  userAgent?: string;
}

export const CURRENT_POLICY_VERSIONS = {
  terms_of_service: '4.1',
  privacy_policy: '4.1',
} as const;

// ==========================================
// STOQWISE SMS CENTRE TYPES
// ==========================================

export type SmsEventType = 'registration' | 'dispatch' | 'arrival' | 'collection';
export type SmsMessageEventType = SmsEventType | 'test' | 'bulk_arrival';
export type SmsGatewayStatus =
  | 'pending_pairing'
  | 'connected'
  | 'disconnected'
  | 'suspended'
  | 'error'
  | 'replaced';

export type SmsMessageStatus =
  | 'queued'
  | 'submitted'
  | 'sent'
  | 'delivered'
  | 'failed'
  | 'unknown'
  | 'skipped_invalid_phone';

export type SmsSenderApprovalStatus =
  | 'not_submitted'
  | 'awaiting_information'
  | 'submitted'
  | 'under_review'
  | 'approved'
  | 'rejected'
  | 'suspended';

export const ALLOWED_SMS_TEMPLATE_VARIABLES = [
  'customer_name',
  'company_name',
  'branch_name',
  'waybill_number',
  'parcel_description',
  'destination',
  'branch_address',
  'branch_phone',
  'conditional_price_info',
  'transportation_price',
  'storekeeping_price',
  'total_amount',
] as const;

export type AllowedSmsTemplateVariable = (typeof ALLOWED_SMS_TEMPLATE_VARIABLES)[number];

export interface SmsCompanySettings {
  companyId: string;
  smsEnabled: boolean;
  triggerOnRegistration: boolean;
  triggerOnDispatch: boolean;
  triggerOnArrival: boolean;
  triggerOnCollection: boolean;
  rateLimitPerMinute: number;
  minIntervalSeconds: number;
  maxRetries: number;
  testSmsVerifiedAt?: string;
  updatedAt: string;
}

export interface SmsGatewayDevice {
  id: string;
  companyId: string;
  branchId?: string;
  deviceName: string;
  deviceModel?: string;
  androidVersion?: string;
  appVersion?: string;
  simSlotLabel?: string;
  simCarrier?: string;
  simPhoneNumber?: string;
  status: SmsGatewayStatus;
  effectiveOnline: boolean;
  smsPermissionGranted: boolean;
  simAvailable: boolean;
  batteryLevel?: number;
  networkType?: string;
  lastHeartbeatAt?: string;
  lastSentAt?: string;
  lastError?: string;
  suspendedReason?: string;
  pairedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SmsTemplateRecord {
  id: string;
  companyId: string;
  eventType: SmsEventType;
  templateBody: string;
  isActive: boolean;
  updatedByName?: string;
  updatedAt: string;
}

export interface SmsSenderApplication {
  id: string;
  companyId: string;
  branchId?: string;
  scopeType: 'company' | 'branch';
  registeredCompanyName: string;
  companyAddress: string;
  contactPersonName: string;
  contactPhone: string;
  requestedSenderId: string;
  supportingDocs: Array<{ name: string; docType: string; sizeBytes?: number; uploadedAt: string }>;
  status: SmsSenderApprovalStatus;
  rejectionReason?: string;
  adminNotes?: string;
  submittedAt?: string;
  reviewedAt?: string;
  createdAt: string;
  updatedAt: string;
}

// ==========================================
// STOQWISE SMS GATEWAY PLATFORM TYPES
// ==========================================

export type GwAccountStatus = 'active' | 'suspended';
export type GwAccountRole = 'user' | 'admin';
export type GwDeviceStatus = 'online' | 'offline' | 'paused' | 'disconnected';
export type GwMessageStatus = 'queued' | 'processing' | 'sent' | 'delivered' | 'failed' | 'unknown';

export interface GwSimSlotInfo {
  slotIndex: number;
  subscriptionId?: number;
  carrierName?: string;
  displayName?: string;
  phoneNumber?: string;
  isDefault?: boolean;
}

export interface GwUserAccount {
  id: string;
  firebaseUid: string;
  email: string;
  fullName: string;
  emailVerified: boolean;
  role: GwAccountRole;
  status: GwAccountStatus;
  rateLimitPerMinute: number;
  dailySmsLimit: number;
  maxDevices: number;
  webhookMaxRetries: number;
  lastLoginAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface GwDeviceRecord {
  id: string;
  accountId: string;
  deviceName: string;
  deviceModel?: string;
  manufacturer?: string;
  androidVersion?: string;
  appVersion?: string;
  simSlots: GwSimSlotInfo[];
  selectedSimSlot: number;
  status: GwDeviceStatus;
  effectiveOnline: boolean;
  isDefault: boolean;
  smsPermissionGranted: boolean;
  phonePermissionGranted: boolean;
  batteryOptimizationIgnored: boolean;
  batteryLevel?: number;
  networkType?: string;
  lastHeartbeatAt?: string;
  lastSentAt?: string;
  lastError?: string;
  pairedAt: string;
  disconnectedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface GwApiKeyRecord {
  id: string;
  accountId: string;
  name: string;
  keyPrefix: string;
  scopes: string[];
  rateLimitPerMinute?: number | null;
  isActive: boolean;
  lastUsedAt?: string;
  revokedAt?: string;
  createdAt: string;
}

export interface GwMessageRecord {
  id: string;
  accountId: string;
  apiKeyId?: string;
  deviceId?: string;
  deviceName?: string;
  requestedDeviceId?: string;
  simSlotUsed?: string;
  simCarrier?: string;
  recipient: string;
  message: string;
  segments: number;
  idempotencyKey: string;
  status: GwMessageStatus;
  deliveryConfirmed: boolean;
  deliveredAt?: string;
  attemptCount: number;
  maxRetries: number;
  leaseExpiresAt?: string;
  nextAttemptAt?: string;
  failureReason?: string;
  sourceApp: 'dashboard' | 'api' | 'stoqwise' | string;
  externalReference?: string;
  submittedAt: string;
  sentAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface GwMessageAttemptRecord {
  id: string;
  messageId: string;
  deviceId?: string;
  deviceName?: string;
  attemptNumber: number;
  status: string;
  errorCode?: string;
  errorMessage?: string;
  carrierHandoffRaw?: string;
  createdAt: string;
  completedAt?: string;
}

export interface GwUsageDayPoint {
  dateKey: string;
  submittedCount: number;
  sentCount: number;
  failedCount: number;
  segmentsCount: number;
}

export interface GwWebhookRecord {
  id: string;
  accountId: string;
  url: string;
  secretPrefix: string;
  events: string[];
  isActive: boolean;
  lastTriggeredAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface GwWebhookDeliveryRecord {
  id: string;
  webhookId: string;
  eventId: string;
  eventType: string;
  status: string;
  attemptCount: number;
  maxAttempts: number;
  nextRetryAt?: string;
  responseStatus?: number;
  responseBody?: string;
  errorMessage?: string;
  createdAt: string;
  deliveredAt?: string;
}

export interface GwAuditLogRecord {
  id: string;
  actorType: string;
  actorLabel: string;
  action: string;
  targetType: string;
  targetId: string;
  details: string;
  createdAt: string;
}

export interface AndroidAppReleaseStatus {
  appName: string;
  packageId: string;
  description: string;
  minAndroidVersion: string;
  apkAvailable: boolean;
  versionName?: string;
  versionCode?: number;
  apkFileName?: string;
  apkSizeBytes?: number;
  apkSha256?: string;
  signingCertSha256?: string;
  signatureVerified?: boolean;
  releaseNotes?: string;
  buildSource?: string;
  releaseTag?: string;
  releaseUrl?: string;
  publishedAt?: string;
  apkDownloadUrl?: string;
}

export interface GwReleaseStatusPayload {
  apkAvailable: boolean;
  sourceAvailable: boolean;
  packageId: string;
  appName?: string;
  minAndroidVersion?: string;
  versionName?: string;
  versionCode?: number;
  apkFileName?: string;
  apkSizeBytes?: number;
  apkSha256?: string;
  signingCertSha256?: string;
  signatureVerified?: boolean;
  releaseNotes?: string;
  buildSource?: string;
  publishedAt?: string;
  sourceZipName: string;
  sourceZipSizeBytes?: number;
  apkDownloadUrl?: string;
  sourceDownloadUrl?: string;
  apps?: AndroidAppReleaseStatus[];
}

export interface StoqwiseGatewayDeviceSnapshot {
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
}

export interface StoqwiseGatewayConnectionSummary {
  companyId: string;
  connectionStatus: 'disconnected' | 'connected' | 'error';
  hasApiKey: boolean;
  apiKeyMasked?: string;
  selectedDeviceId?: string;
  selectedDeviceName?: string;
  devices: StoqwiseGatewayDeviceSnapshot[];
  webhookId?: string;
  webhookUrl: string;
  webhookAutoRegistered: boolean;
  webhookConfigured: boolean;
  lastSyncedAt?: string;
  lastError?: string;
  connectedAt?: string;
  disconnectedAt?: string;
}

export interface SmsMessageRecord {
  id: string;
  companyId: string;
  companyName?: string;
  branchId?: string;
  branchName?: string;
  consignmentId?: string;
  waybillNumber: string;
  eventType: SmsMessageEventType;
  recipientName: string;
  recipientPhone: string;
  renderedContent: string;
  branchAddressUsed?: string;
  estimatedSegments: number;
  status: SmsMessageStatus;
  deliveryProvider?: 'stoqwise_gateway' | 'android_gateway' | string;
  gatewayId?: string;
  gatewayDeviceName?: string;
  providerDeviceId?: string;
  providerBatchId?: string;
  providerMessageId?: string;
  attemptCount: number;
  maxRetries: number;
  nextAttemptAt?: string;
  failureReason?: string;
  isTest: boolean;
  submittedAt?: string;
  sentAt?: string;
  deliveredAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SmsAttemptRecord {
  id: string;
  messageId: string;
  gatewayId?: string;
  gatewayDeviceName?: string;
  attemptNumber: number;
  triggerSource:
    | 'automatic'
    | 'retry_backoff'
    | 'manual_retry'
    | 'test'
    | 'bulk_arrival'
    | 'stoqwise_gateway_webhook'
    | 'stoqwise_gateway_queue'
    | string;
  status: string;
  errorCode?: string;
  errorMessage?: string;
  createdAt: string;
  completedAt?: string;
}

export interface SmsActivationChecklist {
  companyAccountExists: boolean;
  smsAccessEnabled: boolean;
  stoqwiseGatewayConnected: boolean;
  stoqwiseDeviceSelected: boolean;
  androidGatewayPaired: boolean;
  androidGatewayOnline: boolean;
  smsPermissionsConfirmed: boolean;
  simServiceAvailable: boolean;
  testSmsSucceeded: boolean;
  readyForAutomaticSending: boolean;
}

export interface SmsDashboardOverview {
  settings: SmsCompanySettings;
  checklist: SmsActivationChecklist;
  stoqwiseGateway: StoqwiseGatewayConnectionSummary;
  gateways: SmsGatewayDevice[];
  templates: SmsTemplateRecord[];
  senderApplications: SmsSenderApplication[];
  stats: {
    totalMessages: number;
    pendingCount: number;
    submittedCount: number;
    sentCount: number;
    deliveredCount: number;
    failedCount: number;
    skippedCount: number;
    estimatedSegmentsTotal: number;
    sentLastMinute: number;
  };
}

// ==========================================
// STOQWISE AUTOMATED MESSAGE (AUTOMATE) TYPES
// ==========================================

export type AutomateJobStatus = 'PENDING' | 'PROCESSING' | 'SENT' | 'FAILED' | 'RETRYING';

export type AutomateDeliveryStatus =
  | 'not_confirmed'
  | 'submitted_to_network'
  | 'delivered_to_handset'
  | 'failed';

export type AutomateDeviceStatus = 'pending_auth' | 'connected' | 'disconnected' | 'revoked';

export interface AutomateDeviceRecord {
  id: string;
  companyId: string;
  branchId?: string;
  deviceName: string;
  deviceModel?: string;
  androidVersion?: string;
  simCarrier?: string;
  simSlot?: string;
  tokenPrefix?: string;
  status: AutomateDeviceStatus;
  effectiveOnline: boolean;
  permissionsConfirmed: boolean;
  batteryLevel?: number;
  networkType?: string;
  lastPolledAt?: string;
  lastAuthenticatedAt?: string;
  lastSentAt?: string;
  lastError?: string;
  disconnectedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AutomateSmsJobRecord {
  id: string;
  companyId: string;
  branchId?: string;
  branchName?: string;
  deviceId?: string;
  deviceName?: string;
  consignmentId?: string;
  waybillNumber: string;
  eventType: SmsMessageEventType;
  idempotencyKey: string;
  recipientName: string;
  recipientPhone: string;
  message: string;
  status: AutomateJobStatus;
  deliveryConfirmed: boolean;
  deliveryStatus: AutomateDeliveryStatus;
  attemptCount: number;
  maxRetries: number;
  nextAttemptAt?: string;
  failureReason?: string;
  failureCode?: string;
  isTest: boolean;
  processingStartedAt?: string;
  sentAt?: string;
  deliveredAt?: string;
  failedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AutomateJobAttemptRecord {
  id: string;
  jobId: string;
  deviceId?: string;
  deviceName?: string;
  attemptNumber: number;
  triggerSource: string;
  status: string;
  errorCode?: string;
  errorMessage?: string;
  carrierReport?: string;
  createdAt: string;
  completedAt?: string;
}

export interface AutomateFlowTemplateMeta {
  fileName: string;
  sizeBytes: number;
  sha256: string;
  updatedAt: string;
  uploadedByName?: string;
}

export interface AutomateSetupBundle {
  schemaVersion: 'stoqwise-automate-setup/v1';
  companyId: string;
  companyName: string;
  deviceId: string;
  deviceName: string;
  baseUrl: string;
  deviceToken: string;
  authenticateUrl: string;
  pollUrl: string;
  reportUrl: string;
  pollIntervalSeconds: number;
}

export interface AutomatedMessageDashboardData {
  settings: SmsCompanySettings;
  devices: AutomateDeviceRecord[];
  activeDevice: AutomateDeviceRecord | null;
  connectionStatus: 'connected' | 'offline' | 'pending_auth' | 'disconnected';
  setupCompleted: boolean;
  templates: SmsTemplateRecord[];
  hqAddressMissing: boolean;
  branchesMissingAddress: Array<{
    id: string;
    name: string;
    code: string;
    isHeadquarters: boolean;
  }>;
  flowFileAvailable: boolean;
  flowFileMeta: AutomateFlowTemplateMeta | null;
  endpoints: {
    baseUrl: string;
    authenticateUrl: string;
    pollUrl: string;
    reportUrl: string;
    workflowDownloadUrl: string;
    flowFileDownloadUrl: string;
  };
  stats: {
    totalJobs: number;
    pendingCount: number;
    processingCount: number;
    sentCount: number;
    deliveredConfirmedCount: number;
    failedCount: number;
    retryingCount: number;
  };
}

export type SmsGatewayLogStatus =
  | 'PENDING'
  | 'SENT'
  | 'DELIVERED'
  | 'FAILED'
  | 'CANCELLED'
  | 'SKIPPED';

export interface SmsGatewayConfigSummary {
  companyId: string;
  connectionStatus: 'disconnected' | 'connected' | 'error';
  username?: string;
  passwordMasked?: string;
  hasPassword: boolean;
  autoSmsEnabled: boolean;
  ownerTestPhone?: string;
  webhookRegistered: boolean;
  webhookUrl?: string;
  lastConnectedAt?: string;
  lastWebhookAt?: string;
  lastError?: string;
}

export interface SmsGatewayLogRecord {
  id: string;
  companyId: string;
  branchId?: string;
  branchName?: string;
  consignmentId?: string;
  waybillNumber: string;
  eventType: string;
  recipientName: string;
  recipientPhone: string;
  messageBody: string;
  gatewayMessageId?: string;
  status: SmsGatewayLogStatus;
  errorMessage?: string;
  attemptCount: number;
  isTest: boolean;
  sentAt?: string;
  deliveredAt?: string;
  failedAt?: string;
  cancelledAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SmsGatewayApkInfo {
  available: boolean;
  downloadUrl: string;
  fileName: string;
  packageId: string;
  versionName: string;
  versionCode?: number;
  sizeBytes?: number;
  sha256?: string;
  signingCertSha256?: string;
  signatureVerified: boolean;
  minAndroidVersion: string;
  source: 'stoqwise_local' | 'stoqwise_managed_stream' | 'unavailable';
  publishedAt?: string;
  license?: string;
  projectName?: string;
}

export interface SmsGatewayDashboardData {
  config: SmsGatewayConfigSummary;
  settings: SmsCompanySettings;
  templates: SmsTemplateRecord[];
  localApkAvailable: boolean;
  apkDownloadUrl: string;
  officialApkUrl: string;
  apkInfo?: SmsGatewayApkInfo;
  hqAddressMissing: boolean;
  branchesMissingAddress: Array<{
    id: string;
    name: string;
    code: string;
    isHeadquarters: boolean;
  }>;
  stats: {
    totalLogs: number;
    pendingCount: number;
    sentCount: number;
    deliveredCount: number;
    failedCount: number;
    cancelledCount: number;
    todayTotal?: number;
    statsDate?: string;
    timezone?: string;
  };
}

// ==========================================
// STOQWISE AI ASSISTANT TYPES
// ==========================================

export type AiAttachmentKind = 'image' | 'document';

export interface AiAttachmentMeta {
  name: string;
  mimeType: string;
  sizeBytes: number;
  kind: AiAttachmentKind;
  previewDataUrl?: string;
}

export interface AiSourceCitation {
  url: string;
  title?: string;
}

export interface AiConversationSummary {
  id: string;
  title: string;
  provider: string;
  model: string;
  messageCount: number;
  lastMessagePreview?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AiMessageRecord {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  attachments?: AiAttachmentMeta[];
  sources?: AiSourceCitation[];
  provider?: string;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  latencyMs?: number;
  usedWebSearch: boolean;
  toolsUsed?: string[];
  createdAt: string;
}

export interface AiCapabilities {
  textChat: boolean;
  streaming: boolean;
  conversationHistory: boolean;
  imageUnderstanding: boolean;
  documentAnalysis: boolean;
  webSearch: boolean;
  voiceInput: boolean;
  voiceOutput: boolean;
}

export interface AiStatusPayload {
  available: boolean;
  provider: string;
  providerLabel: string;
  model: string;
  modelLabel: string;
  voiceTranscribeModel: string;
  voiceTtsModel: string;
  capabilities: AiCapabilities;
  burstLimitPerMinute: number;
  maxAttachmentSizeBytes: number;
  maxAttachmentsPerMessage: number;
}

export interface AiUsageSummary {
  totalRequests: number;
  chatRequests: number;
  transcribeRequests: number;
  ttsRequests: number;
  webSearchRequests: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalConversations: number;
  failedRequests: number;
  avgLatencyMs: number;
  last30DaysRequests: number;
}



