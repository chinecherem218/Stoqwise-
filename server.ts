import 'dotenv/config';
import express, { Request, Response, NextFunction } from 'express';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import {
  stoqwiseDb,
  hashPassword,
  verifyPassword,
  DatabaseQueryError,
  ConflictError,
  ValidationError,
} from './server/db.ts';
import { adminAuth } from './src/lib/firebase-admin.ts';
import { isValidConsignmentCode } from './server/codeGenerator.ts';
import { smsEngine } from './server/smsEngine.ts';
import { automateEngine } from './server/automateEngine.ts';
import {
  getDirectSmsGatewayApkInfo,
  getLocalSmsGatewayApkPath,
  smsGateAppEngine,
} from './server/smsGateAppEngine.ts';
import {
  checkAndSyncCapcom6Update,
  getCapcom6LicenseText,
} from './server/capcom6GatewayHosting.ts';
import { gatewayEngine } from './server/gatewayEngine.ts';
import { registerGatewayRoutes } from './server/gatewayRoutes.ts';
import { registerAiAssistantRoutes } from './server/aiAssistant/routes.ts';
import { User, UserRole, UserPermissions, Branch, Company, CompanySubscriptionInfo, SubscriptionTier, STOQWISE_PLAN_CONFIG, normalizeSubscriptionTier, SmsEventType, SmsSenderApprovalStatus, CURRENT_POLICY_VERSIONS } from './src/types.ts';
import {
  isHeadquartersBranch,
  isPlaceholderAddress,
  isValidPhoneNumberInput,
} from './src/utils/collectionAddressUtils.ts';
import {
  scanWaybillBuffer,
  MAX_SCANCORE_BYTES,
  prewarmScanCore,
} from './server/scanCore/engine.ts';
import type {
  ScanCompanyContext,
  ScanImageCondition,
} from './src/scanCore/types.ts';
import {
  resolveLatestMainStoqwiseApkRelease,
  streamGithubAssetById,
  streamGithubReleaseApk,
} from './server/githubReleaseService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isProduction = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT) || 3000;

const app = express();

// ==========================================
// CORS FOR STATIC CUSTOM-DOMAIN FRONTEND
// ==========================================

const DEFAULT_CORS_ORIGINS = [
  'https://stoqwise.com.ng',
  'https://www.stoqwise.com.ng',
  'https://chinecherem218.github.io',
  'https://stoqwise.ai.studio',
];

function buildAllowedCorsOrigins(): Set<string> {
  const allowed = new Set<string>(DEFAULT_CORS_ORIGINS);
  const addOrigin = (raw?: string) => {
    if (!raw) return;
    const trimmed = raw.trim().replace(/\/+$/, '');
    if (!trimmed || trimmed === 'MY_APP_URL') return;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        allowed.add(`${parsed.protocol}//${parsed.host}`);
      }
    } catch {
      // Ignore malformed origin entries
    }
  };
  addOrigin(process.env.APP_URL);
  for (const entry of (process.env.CORS_ALLOWED_ORIGINS || '').split(',')) {
    addOrigin(entry);
  }
  return allowed;
}

const ALLOWED_CORS_ORIGINS = buildAllowedCorsOrigins();
const ALLOWED_CORS_METHODS = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
const ALLOWED_CORS_HEADERS = [
  'Content-Type',
  'Accept',
  'Authorization',
  'Idempotency-Key',
  'Cache-Control',
  'Pragma',
  'X-Requested-With',
  'X-User-Id',
  'X-Company-Id',
  'X-Api-Key',
  'X-Device-Token',
  'X-Webhook-Token',
  'X-Scan-Condition',
  'X-Scan-Verify',
  'X-Scan-Pass',
  'X-Scan-Bypass-Cache',
].join(', ');

function isAllowedCorsOrigin(origin: string): boolean {
  if (ALLOWED_CORS_ORIGINS.has(origin)) return true;
  if (!isProduction && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
    return true;
  }
  return false;
}

app.use(['/api', '/downloads'], (req: Request, res: Response, next: NextFunction) => {
  const origin = req.headers.origin;
  res.vary('Origin');
  if (typeof origin === 'string' && isAllowedCorsOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', ALLOWED_CORS_METHODS);
    res.setHeader('Access-Control-Allow-Headers', ALLOWED_CORS_HEADERS);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, Content-Length');
    res.setHeader('Access-Control-Max-Age', '86400');
  }
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  return next();
});

// Increase JSON body limit for gallery photos and payment screenshots (base64)
// Preserve exact rawBody buffer for HMAC-SHA256 webhook signature verification
app.use(
  express.json({
    limit: '40mb',
    verify: (req: any, _res, buf) => {
      req.rawBody = buf;
    },
  })
);
app.use(express.urlencoded({ extended: true, limit: '40mb' }));

function handleRouteError(res: Response, err: unknown, fallbackMessage: string) {
  if (err instanceof ValidationError) {
    return res.status(err.statusCode).json({ error: err.message });
  }
  if (
    typeof (err as any)?.statusCode === 'number' &&
    (err as any).statusCode >= 400 &&
    (err as any).statusCode < 500
  ) {
    return res.status((err as any).statusCode).json({ error: (err as any).message || fallbackMessage });
  }
  if (err instanceof ConflictError) {
    return res.status(409).json({ error: err.message });
  }
  if (err instanceof DatabaseQueryError) {
    return res.status(503).json({
      error: 'Database service temporarily unavailable. Please try again in a moment.',
      dbError: true,
    });
  }
  console.error(fallbackMessage, err);
  const msg = err instanceof Error && err.message ? err.message : fallbackMessage;
  return res.status(500).json({ error: msg });
}

// ==========================================
// SEO: ROBOTS.TXT & SITEMAP.XML
// ==========================================

function resolveStaticSeoFile(filename: 'robots.txt' | 'sitemap.xml' | 'llms.txt'): string | null {
  const candidates = [
    path.resolve(__dirname, 'public', filename),
    path.resolve(__dirname, 'dist', filename),
  ];
  for (const filePath of candidates) {
    if (fs.existsSync(filePath)) return filePath;
  }
  return null;
}

app.get('/robots.txt', (_req: Request, res: Response) => {
  const filePath = resolveStaticSeoFile('robots.txt');
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  if (filePath) {
    return res.sendFile(filePath);
  }
  return res.status(404).send('robots.txt not found');
});

app.get('/sitemap.xml', (_req: Request, res: Response) => {
  const filePath = resolveStaticSeoFile('sitemap.xml');
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  if (filePath) {
    return res.sendFile(filePath);
  }
  return res.status(404).send('sitemap.xml not found');
});

app.get('/llms.txt', (_req: Request, res: Response) => {
  const filePath = resolveStaticSeoFile('llms.txt');
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  if (filePath) {
    return res.sendFile(filePath);
  }
  return res.status(404).send('llms.txt not found');
});

// Auth Middleware: Extracts x-user-id / x-company-id headers and verifies against Cloud SQL
async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const userId = req.headers['x-user-id'] as string;
  const companyId = req.headers['x-company-id'] as string;

  if (!userId || !companyId) {
    return res.status(401).json({ error: 'Authentication required. Please log in.' });
  }

  try {
    const [user, companyAuth] = await Promise.all([
      stoqwiseDb.getUserById(userId),
      stoqwiseDb.getCompanyAndSubscription(companyId),
    ]);
    if (!user || user.companyId !== companyId || user.status === 'inactive') {
      return res.status(401).json({ error: 'Invalid or inactive session. Please log in again.' });
    }

    (req as any).user = user;
    (req as any).companyId = companyId;
    (req as any).company = companyAuth?.company;
    (req as any).subscription = companyAuth?.subscription;
    next();
  } catch (err) {
    return handleRouteError(res, err, 'Unable to verify authentication session.');
  }
}

// Scanner Auth Middleware: Verifies Firebase ID Bearer token when provided,
// otherwise verifies the existing STOQWISE Cloud SQL session via requireAuth.
async function requireScanAuth(req: Request, res: Response, next: NextFunction) {
  const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
  if (!authHeader) {
    return requireAuth(req, res, next);
  }

  if (!authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Invalid authentication header format. Please log in again.' });
  }

  const idToken = authHeader.slice(7).trim();
  if (!idToken) {
    return res.status(401).json({ error: 'Authentication required. Please log in.' });
  }

  let decoded: Awaited<ReturnType<typeof adminAuth.verifyIdToken>>;
  try {
    decoded = await adminAuth.verifyIdToken(idToken);
  } catch {
    return res.status(401).json({ error: 'Your session has expired or is invalid. Please log in again.' });
  }

  const verifiedEmail = (decoded.email || '').trim().toLowerCase();
  const headerUserId = typeof req.headers['x-user-id'] === 'string' ? req.headers['x-user-id'].trim() : '';
  const headerCompanyId = typeof req.headers['x-company-id'] === 'string' ? req.headers['x-company-id'].trim() : '';

  try {
    let user: User | undefined;
    let companyAuth: Awaited<ReturnType<typeof stoqwiseDb.getCompanyAndSubscription>>;
    if (headerUserId && headerCompanyId) {
      const [fetchedUser, fetchedCompanyAuth] = await Promise.all([
        stoqwiseDb.getUserById(headerUserId),
        stoqwiseDb.getCompanyAndSubscription(headerCompanyId),
      ]);
      user = fetchedUser;
      companyAuth = fetchedCompanyAuth;
      if (!user || user.companyId !== headerCompanyId || user.status === 'inactive') {
        return res.status(401).json({ error: 'Invalid or inactive session. Please log in again.' });
      }
      if (verifiedEmail && user.email.trim().toLowerCase() !== verifiedEmail) {
        return res.status(401).json({ error: 'Authentication account mismatch. Please log in again.' });
      }
    } else if (verifiedEmail) {
      user = await stoqwiseDb.getUserByEmail(verifiedEmail);
      if (!user || user.status === 'inactive') {
        return res.status(401).json({ error: 'No active STOQWISE account matches this session.' });
      }
      companyAuth = await stoqwiseDb.getCompanyAndSubscription(user.companyId);
    } else {
      return res.status(401).json({ error: 'Authentication required. Please log in.' });
    }

    if (!companyAuth?.company) {
      return res.status(401).json({ error: 'Associated company account not found.' });
    }

    (req as any).user = user;
    (req as any).companyId = user.companyId;
    (req as any).company = companyAuth.company;
    (req as any).subscription = companyAuth.subscription;
    (req as any).firebaseUid = decoded.uid;
    return next();
  } catch (err) {
    return handleRouteError(res, err, 'Unable to verify authentication session.');
  }
}

// Middleware: Blocks suspended companies on operational endpoints while preserving read/billing access
function requireNotSuspended(req: Request, res: Response, next: NextFunction) {
  const sub = (req as any).subscription as CompanySubscriptionInfo | undefined;
  if (sub?.isSuspended) {
    return res.status(403).json({
      error: sub.suspendedReason || 'Your company account is currently suspended. Please contact STOQWISE support.',
      suspended: true,
      subscription: sub,
    });
  }
  next();
}

// Middleware: Enforces active free trial or active STOQWISE Pro subscription for write & Pro operations
function requireActiveSubscription(req: Request, res: Response, next: NextFunction) {
  const sub = (req as any).subscription as CompanySubscriptionInfo | undefined;
  if (!sub) {
    return res.status(404).json({ error: 'Company subscription record not found.' });
  }
  if (sub.isSuspended) {
    return res.status(403).json({
      error: sub.suspendedReason || 'Your company account is currently suspended. Please contact STOQWISE support.',
      suspended: true,
      subscription: sub,
    });
  }
  if (!sub.hasFullAccess) {
    const isWaybillScan = (req.originalUrl || req.path || '').includes('/api/waybill-scan');
    if (isWaybillScan) {
      return res.status(402).json({
        error: 'Please subscribe or renew your STOQWISE plan to continue using AI waybill scanning.',
        subscriptionExpired: true,
        subscription: sub,
      });
    }
    const proMonthly = Number(sub.proPriceNgn ?? 10000).toLocaleString();
    const bizMonthly = Number(sub.businessPriceNgn ?? 15000).toLocaleString();
    return res.status(402).json({
      error: `Your ${sub.trialDays}-day free trial or STOQWISE subscription has expired. Existing records remain preserved for viewing and parcel collection. Subscribe to STOQWISE PRO (₦${proMonthly}/month) or STOQWISE BUSINESS (₦${bizMonthly}/month) to unlock full service.`,
      subscriptionExpired: true,
      subscription: sub,
    });
  }
  next();
}

// Private Platform Owner Admin Middleware
async function requirePlatformAdmin(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    return res.status(401).json({ error: 'Owner admin authentication required.' });
  }
  try {
    const valid = await stoqwiseDb.verifyAdminSessionToken(token);
    if (!valid) {
      return res.status(401).json({ error: 'Admin session expired or invalid. Please sign in again.' });
    }
    (req as any).adminToken = token;
    next();
  } catch (err) {
    return handleRouteError(res, err, 'Failed to verify admin session.');
  }
}

// ==========================================
// AUTHENTICATION & FIREBASE EMAIL VERIFICATION ROUTES
// ==========================================

async function verifyFirebaseEmailIdToken(idToken: string, expectedEmail: string): Promise<void> {
  const cleanToken = String(idToken || '').trim();
  const cleanEmail = String(expectedEmail || '').trim().toLowerCase();
  if (!cleanToken) {
    throw new ValidationError('Please verify your email address via the Firebase verification link before continuing.');
  }
  let decoded: Awaited<ReturnType<typeof adminAuth.verifyIdToken>>;
  try {
    decoded = await adminAuth.verifyIdToken(cleanToken);
  } catch {
    throw new ValidationError(
      'Firebase email verification session is invalid or expired. Please check your verification status and try again.',
      401
    );
  }
  if (!decoded.email_verified) {
    throw new ValidationError(
      'Your email address has not been verified yet. Please click the verification link in your email inbox and try again.'
    );
  }
  if ((decoded.email || '').trim().toLowerCase() !== cleanEmail) {
    throw new ValidationError('The verified Firebase email does not match the email address entered on the form.');
  }
}

app.get('/api/auth/email-verification/status', (_req: Request, res: Response) => {
  return res.json({
    success: true,
    configured: true,
    provider: 'firebase',
  });
});

app.post('/api/auth/check-email', async (req: Request, res: Response) => {
  try {
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ available: false, error: 'Please enter a valid email address.' });
    }
    const existingUser = await stoqwiseDb.getUserByEmail(cleanEmail);
    if (existingUser) {
      return res.status(409).json({
        available: false,
        error: 'An account with this email address already exists.',
      });
    }
    return res.json({ available: true });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to check email availability.');
  }
});

// Register Company & First Administrator (Atomic Cloud SQL transaction)
app.post('/api/auth/register-company', async (req: Request, res: Response) => {
  try {
    const {
      companyName,
      companyProfile,
      companyAddress,
      companyState,
      contactPhone,
      adminFullName,
      adminUsername,
      adminEmail,
      firebaseIdToken,
      adminPassword,
      adminPasswordConfirm,
      referralCode,
      acceptedTerms,
      acceptedPrivacy,
      customCompanyCode,
      companyCode,
    } = req.body;

    if (!companyName || !adminFullName || !adminEmail || !adminPassword) {
      return res.status(400).json({ error: 'All essential company and administrator fields are required.' });
    }

    if (isPlaceholderAddress(companyAddress)) {
      return res.status(400).json({
        error: 'Headquarters Address is required (street, area, and city) and cannot be blank or a placeholder.',
      });
    }

    if (!firebaseIdToken) {
      return res.status(400).json({
        error: 'Please verify your email address with Firebase Authentication before completing registration.',
      });
    }

    if (!acceptedTerms || !acceptedPrivacy) {
      return res.status(400).json({
        error: 'You must explicitly review and accept both the STOQWISE Terms of Service and Privacy Policy to complete registration.',
      });
    }

    if (adminPassword !== adminPasswordConfirm) {
      return res.status(400).json({ error: 'Password confirmation does not match.' });
    }

    if (String(adminPassword).length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    }

    const cleanEmail = String(adminEmail).trim().toLowerCase();
    await verifyFirebaseEmailIdToken(firebaseIdToken, cleanEmail);

    const { hash, salt } = hashPassword(adminPassword);
    const ipAddress = req.ip || (req.headers['x-forwarded-for'] as string) || '';
    const userAgent = req.get('user-agent') || '';

    const setupResult = await stoqwiseDb.registerCompanyWithSetup({
      companyName,
      customCompanyCode,
      suggestedCode: companyCode,
      companyProfile,
      companyAddress,
      companyState,
      contactPhone,
      adminFullName,
      adminUsername,
      adminEmail: cleanEmail,
      firebaseEmailVerified: true,
      passwordHash: hash,
      salt,
      referralCode,
      ipAddress,
      userAgent,
    });

    return res.json({
      success: true,
      company: setupResult.company,
      user: setupResult.user,
      subscription: setupResult.subscription,
      policyStatus: {
        needsAcceptance: false,
        currentTermsVersion: CURRENT_POLICY_VERSIONS.terms_of_service,
        currentPrivacyVersion: CURRENT_POLICY_VERSIONS.privacy_policy,
      },
    });
  } catch (err) {
    return handleRouteError(res, err, 'Server error during registration.');
  }
});

// Login
app.post('/api/auth/login', async (req: Request, res: Response) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const cleanLower = String(email).trim().toLowerCase();
    const user = await stoqwiseDb.getUserByEmail(cleanLower);

    if (!user) {
      return res.status(401).json({ error: 'Invalid login credentials. Please check your registered email address.' });
    }

    if (user.status === 'inactive') {
      return res.status(403).json({ error: 'This employee account is deactivated. Contact your administrator.' });
    }

    let valid = verifyPassword(password, user.passwordHash, user.salt);
    if (!valid && typeof password === 'string') {
      valid = verifyPassword(password.trim(), user.passwordHash, user.salt);
    }

    if (!valid) {
      return res.status(401).json({ error: 'Invalid login credentials. Please check your password.' });
    }

    const company = await stoqwiseDb.getCompany(user.companyId);
    if (!company) {
      return res.status(404).json({ error: 'Associated company not found.' });
    }

    await stoqwiseDb.updateUser(user.id, { lastLoginAt: new Date().toISOString() });
    const [policyStatus, subscription, resolvedPreferredBranchId] = await Promise.all([
      stoqwiseDb.checkUserPolicyAcceptance(user.id),
      stoqwiseDb.getCompanySubscriptionInfo(company.id),
      stoqwiseDb.resolveValidPreferredBranch(user),
    ]);

    const { passwordHash, salt, ...safeUser } = user;
    return res.json({
      success: true,
      user: { ...safeUser, preferredBranchId: resolvedPreferredBranchId },
      company,
      subscription,
      policyStatus,
    });
  } catch (err) {
    return handleRouteError(res, err, 'Server error during login.');
  }
});

// Get current authenticated user with validated preferredBranchId, company, and subscription
app.get('/api/auth/me', requireAuth, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const company = (req as any).company as Company;
    const subscription = (req as any).subscription as CompanySubscriptionInfo;
    const resolvedPreferredBranchId = await stoqwiseDb.resolveValidPreferredBranch(user);
    return res.json({
      success: true,
      user: { ...user, preferredBranchId: resolvedPreferredBranchId },
      company,
      subscription,
    });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load authenticated profile.');
  }
});

// Persist the user's preferred active branch against their backend account
app.put('/api/auth/preferred-branch', requireAuth, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const rawBranchId = typeof req.body?.branchId === 'string' ? req.body.branchId.trim() : '';

    if (!rawBranchId) {
      return res.status(400).json({ error: 'A valid branchId is required.' });
    }

    const companyBranches = await stoqwiseDb.getBranches(user.companyId);
    const targetBranch = companyBranches.find((b) => b.id === rawBranchId);
    if (!targetBranch) {
      return res.status(404).json({ error: 'Selected branch was not found in your company.' });
    }
    if (targetBranch.status === 'inactive') {
      return res.status(400).json({ error: 'Cannot set an inactive branch as your active branch.' });
    }

    const hasAccess =
      user.role === 'admin' ||
      Boolean(user.permissions?.canAccessAllBranches) ||
      !user.branchId ||
      user.branchId === targetBranch.id;

    if (!hasAccess) {
      return res.status(403).json({ error: 'You do not have permission to access this branch.' });
    }

    const updated = await stoqwiseDb.updateUser(
      user.id,
      { preferredBranchId: targetBranch.id },
      user.companyId
    );
    if (!updated) {
      return res.status(404).json({ error: 'User account not found.' });
    }

    return res.json({
      success: true,
      preferredBranchId: updated.preferredBranchId ?? targetBranch.id,
      user: updated,
    });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to save preferred branch.');
  }
});

// Password recovery / reset (Requires verified Firebase Authentication ID token matching account email)
app.post('/api/auth/recover-password', async (req: Request, res: Response) => {
  try {
    const { email, newPassword, firebaseIdToken } = req.body;
    if (!email || !newPassword) {
      return res.status(400).json({ error: 'Email and new password are required.' });
    }
    if (String(newPassword).length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    }
    if (!firebaseIdToken) {
      return res.status(401).json({
        error: 'Email verification via Firebase Authentication is required before resetting your password.',
      });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    await verifyFirebaseEmailIdToken(firebaseIdToken, cleanEmail);

    const user = await stoqwiseDb.getUserByEmail(cleanEmail);
    if (!user) {
      return res.status(404).json({ error: 'No account found with this email address.' });
    }

    const { hash, salt } = hashPassword(newPassword);
    await stoqwiseDb.updateUser(user.id, { passwordHash: hash, salt });

    await stoqwiseDb.createAuditLog({
      companyId: user.companyId,
      userId: user.id,
      userName: user.fullName,
      action: 'PASSWORD_RESET',
      entityType: 'USER',
      entityId: user.id,
      details: 'User password was reset via Firebase-verified recovery process.',
    });

    return res.json({ success: true, message: 'Password has been reset successfully. Please log in.' });
  } catch (err) {
    return handleRouteError(res, err, 'Server error during password recovery.');
  }
});

// Owner / User Password Change (Authenticated)
app.post('/api/auth/change-password', requireAuth, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const { currentPassword, newPassword, confirmNewPassword } = req.body;

    if (!currentPassword || !newPassword || !confirmNewPassword) {
      return res.status(400).json({ error: 'Current password, new password, and confirmation are required.' });
    }

    if (newPassword !== confirmNewPassword) {
      return res.status(400).json({ error: 'New password and confirmation do not match.' });
    }

    if (String(newPassword).length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters long.' });
    }

    const fullUser = await stoqwiseDb.getUserById(user.id);
    if (!fullUser) {
      return res.status(404).json({ error: 'User account not found.' });
    }

    let valid = verifyPassword(currentPassword, fullUser.passwordHash, fullUser.salt);
    if (!valid && typeof currentPassword === 'string') {
      valid = verifyPassword(currentPassword.trim(), fullUser.passwordHash, fullUser.salt);
    }

    if (!valid) {
      return res.status(400).json({ error: 'Current password is incorrect. Please re-enter your current password.' });
    }

    const { hash, salt } = hashPassword(newPassword);
    await stoqwiseDb.updateUser(user.id, { passwordHash: hash, salt });

    await stoqwiseDb.createAuditLog({
      companyId: user.companyId,
      userId: user.id,
      userName: user.fullName,
      action: 'OWNER_PASSWORD_CHANGED',
      entityType: 'USER',
      entityId: user.id,
      details: `Password changed securely for account '${user.email}' (${user.role}).`,
    });

    return res.json({ success: true, message: 'Password has been successfully changed.' });
  } catch (err) {
    return handleRouteError(res, err, 'Server error while updating password.');
  }
});

// Check policy acceptance status for current authenticated user
app.get('/api/auth/policy-status', requireAuth, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const status = await stoqwiseDb.checkUserPolicyAcceptance(user.id);
    return res.json({ success: true, ...status });
  } catch (err) {
    return handleRouteError(res, err, 'Server error checking policy status.');
  }
});

// Submit explicit policy acceptance for current user
app.post('/api/auth/accept-policies', requireAuth, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const { acceptTerms, acceptPrivacy, termsVersion, privacyVersion } = req.body;

    const ipAddress = req.ip || (req.headers['x-forwarded-for'] as string) || '';
    const userAgent = req.get('user-agent') || '';

    if (acceptTerms) {
      await stoqwiseDb.recordPolicyAcceptance({
        userId: user.id,
        companyId: user.companyId,
        documentType: 'terms_of_service',
        documentName: 'Terms of Service',
        version: termsVersion || CURRENT_POLICY_VERSIONS.terms_of_service,
        ipAddress,
        userAgent,
      });

      await stoqwiseDb.createAuditLog({
        companyId: user.companyId,
        userId: user.id,
        userName: user.fullName,
        action: 'TERMS_OF_SERVICE_ACCEPTED',
        entityType: 'POLICY',
        entityId: 'terms_of_service',
        details: `User accepted Terms of Service v${termsVersion || CURRENT_POLICY_VERSIONS.terms_of_service}`,
      });
    }

    if (acceptPrivacy) {
      await stoqwiseDb.recordPolicyAcceptance({
        userId: user.id,
        companyId: user.companyId,
        documentType: 'privacy_policy',
        documentName: 'Privacy Policy',
        version: privacyVersion || CURRENT_POLICY_VERSIONS.privacy_policy,
        ipAddress,
        userAgent,
      });

      await stoqwiseDb.createAuditLog({
        companyId: user.companyId,
        userId: user.id,
        userName: user.fullName,
        action: 'PRIVACY_POLICY_ACCEPTED',
        entityType: 'POLICY',
        entityId: 'privacy_policy',
        details: `User accepted Privacy Policy v${privacyVersion || CURRENT_POLICY_VERSIONS.privacy_policy}`,
      });
    }

    const updatedStatus = await stoqwiseDb.checkUserPolicyAcceptance(user.id);
    return res.json({
      success: true,
      message: 'Policy acceptance recorded successfully.',
      ...updatedStatus,
    });
  } catch (err) {
    return handleRouteError(res, err, 'Server error saving policy acceptance.');
  }
});

// Update STOQWISE Username (Authenticated)
app.put('/api/auth/username', requireAuth, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const { username } = req.body;
    if (!username || !String(username).trim()) {
      return res.status(400).json({ error: 'STOQWISE username is required.' });
    }

    const updated = await stoqwiseDb.updateUser(user.id, { username: String(username).trim() }, user.companyId);
    if (!updated) {
      return res.status(404).json({ error: 'User account not found.' });
    }

    await stoqwiseDb.createAuditLog({
      companyId: user.companyId,
      userId: user.id,
      userName: user.fullName,
      action: 'USERNAME_UPDATED',
      entityType: 'USER',
      entityId: user.id,
      newValue: updated.username,
      details: `Updated STOQWISE username to '@${updated.username}'.`,
    });

    return res.json({ success: true, user: updated });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to update username.');
  }
});

// Change Email with Mandatory Firebase Email Verification (Authenticated)
app.post('/api/auth/change-email', requireAuth, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const { newEmail, firebaseIdToken } = req.body;
    const cleanEmail = String(newEmail || '').trim().toLowerCase();

    if (!cleanEmail || !firebaseIdToken) {
      return res.status(400).json({ error: 'New email address and Firebase verification token are required.' });
    }

    const existing = await stoqwiseDb.getUserByEmail(cleanEmail);
    if (existing && existing.id !== user.id) {
      return res.status(409).json({ error: 'An account with this email address already exists.' });
    }

    await verifyFirebaseEmailIdToken(firebaseIdToken, cleanEmail);

    const updated = await stoqwiseDb.updateUser(
      user.id,
      { email: cleanEmail, emailVerified: true },
      user.companyId
    );
    if (!updated) {
      return res.status(404).json({ error: 'User account not found.' });
    }

    await stoqwiseDb.createAuditLog({
      companyId: user.companyId,
      userId: user.id,
      userName: user.fullName,
      action: 'EMAIL_CHANGED',
      entityType: 'USER',
      entityId: user.id,
      previousValue: user.email,
      newValue: cleanEmail,
      details: `Verified and updated login email from '${user.email}' to '${cleanEmail}'.`,
    });

    return res.json({ success: true, user: updated });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to change email address.');
  }
});

// ==========================================
// COMPANY & ORGANISATION ROUTES
// ==========================================

app.get('/api/company', requireAuth, async (req: Request, res: Response) => {
  try {
    const company = await stoqwiseDb.getCompany((req as any).companyId);
    const subscription = (req as any).subscription;
    return res.json({ company, subscription });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to fetch company profile.');
  }
});

app.get('/api/companies/:id', requireAuth, async (req: Request, res: Response) => {
  try {
    if (req.params.id !== (req as any).companyId) {
      return res.status(403).json({ error: 'Access denied to external company record.' });
    }
    const company = await stoqwiseDb.getCompany(req.params.id);
    if (!company) {
      return res.status(404).json({ error: 'Company not found' });
    }
    return res.json({
      company: {
        id: company.id,
        name: company.name,
        code: company.code,
        contactPhone: company.contactPhone,
        contactEmail: company.contactEmail,
        address: company.address,
        state: company.state,
      },
    });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load company details.');
  }
});

app.put('/api/company', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (user.role !== 'admin' && !user.permissions.canManageSettings) {
      return res.status(403).json({ error: 'Administrator permissions required to update company profile.' });
    }

    const updated = await stoqwiseDb.updateCompany(user.companyId, req.body);
    await stoqwiseDb.createAuditLog({
      companyId: user.companyId,
      userId: user.id,
      userName: user.fullName,
      action: 'COMPANY_PROFILE_UPDATED',
      entityType: 'COMPANY',
      entityId: user.companyId,
      details: 'Company settings and profile information updated.',
    });

    return res.json({ company: updated });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to update company profile.');
  }
});

// Departments
app.get('/api/departments', requireAuth, async (req: Request, res: Response) => {
  try {
    const list = await stoqwiseDb.getDepartments((req as any).companyId);
    return res.json({ departments: list });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load departments.');
  }
});

app.post('/api/departments', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (user.role !== 'admin') {
      return res.status(403).json({ error: 'Administrator access required.' });
    }

    const { name, description } = req.body;
    if (!name) return res.status(400).json({ error: 'Department name is required.' });

    const dept = await stoqwiseDb.createDepartment({
      id: `dept_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      companyId: user.companyId,
      name: name.trim(),
      description: description || '',
      status: 'active',
      createdAt: new Date().toISOString(),
    });

    return res.json({ department: dept });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to create department.');
  }
});

app.put('/api/departments/:id', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (user.role !== 'admin') return res.status(403).json({ error: 'Administrator access required.' });

    const updated = await stoqwiseDb.updateDepartment(req.params.id, req.body, user.companyId);
    if (!updated) {
      return res.status(404).json({ error: 'Department not found in your company.' });
    }
    return res.json({ department: updated });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to update department.');
  }
});

// Branches
app.get('/api/branches', requireAuth, async (req: Request, res: Response) => {
  try {
    const list = await stoqwiseDb.getBranches((req as any).companyId);
    return res.json({ branches: list });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load branches.');
  }
});

app.post('/api/branches', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (user.role !== 'admin') return res.status(403).json({ error: 'Administrator access required.' });

    const { name, code, address, state, phone, isHeadquarters } = req.body;
    if (!name || !code) return res.status(400).json({ error: 'Branch name and branch code are required.' });
    if (isPlaceholderAddress(address)) {
      return res.status(400).json({
        error: 'Full Branch Address is required (street, area, and city) and cannot be blank or a generic placeholder.',
      });
    }
    if (!state || !String(state).trim()) {
      return res.status(400).json({ error: 'Branch state is required.' });
    }
    if (!isValidPhoneNumberInput(phone)) {
      return res.status(400).json({ error: 'A valid Branch Contact Phone number is required.' });
    }

    // Backend plan limit enforcement (PRO: 2 branches, BUSINESS: 4 branches)
    const sub = (req as any).subscription as CompanySubscriptionInfo | undefined;
    const tier: SubscriptionTier = normalizeSubscriptionTier(sub?.subscriptionTier);
    const maxBranches = sub?.maxBranches ?? STOQWISE_PLAN_CONFIG[tier].maxBranches;
    const activeBranchCount = await stoqwiseDb.countActiveBranches(user.companyId);
    if (activeBranchCount >= maxBranches) {
      const upgradeHint =
        tier === 'pro'
          ? ` Upgrade to STOQWISE BUSINESS (₦${Number(sub?.businessPriceNgn ?? 15000).toLocaleString()}/month) to unlock up to ${STOQWISE_PLAN_CONFIG.business.maxBranches} branches.`
          : '';
      return res.status(403).json({
        error: `Branch limit reached: your ${STOQWISE_PLAN_CONFIG[tier].label} plan allows a maximum of ${maxBranches} active branches.${upgradeHint}`,
        limitReached: true,
        resource: 'branches',
        currentCount: activeBranchCount,
        maxAllowed: maxBranches,
        subscriptionTier: tier,
      });
    }

    const branch = await stoqwiseDb.createBranch({
      id: `br_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      companyId: user.companyId,
      name: name.trim(),
      code: code.trim().toUpperCase(),
      address: address.trim(),
      state: state.trim(),
      phone: phone.trim(),
      isHeadquarters: !!isHeadquarters,
      status: 'active',
      createdAt: new Date().toISOString(),
    });

    await stoqwiseDb.createAuditLog({
      companyId: user.companyId,
      userId: user.id,
      userName: user.fullName,
      action: 'BRANCH_CREATED',
      entityType: 'BRANCH',
      entityId: branch.id,
      details: `Added new branch terminal '${branch.name}' (${branch.code}).`,
    });

    return res.json({ branch });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to create branch.');
  }
});

// Edit branch (Business owners / admins of the company)
app.put('/api/branches/:id', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (user.role !== 'admin' && !user.permissions.canManageSettings) {
      return res.status(403).json({ error: 'Business owner / administrator access required to edit branch.' });
    }

    const { name, code, address, state, phone, status, isHeadquarters } = req.body;
    const updates: Partial<Branch> = {};
    if (name !== undefined) updates.name = name.trim();
    if (code !== undefined) updates.code = code.trim().toUpperCase();
    if (address !== undefined) updates.address = address.trim();
    if (state !== undefined) updates.state = state.trim();
    if (phone !== undefined) updates.phone = phone.trim();
    if (isHeadquarters !== undefined) updates.isHeadquarters = !!isHeadquarters;
    if (status !== undefined) updates.status = status;

    if (status === 'active') {
      const companyBranches = await stoqwiseDb.getBranches(user.companyId);
      const target = companyBranches.find((b) => b.id === req.params.id);
      if (target && target.status !== 'active') {
        const sub = (req as any).subscription as CompanySubscriptionInfo | undefined;
        const tier: SubscriptionTier = normalizeSubscriptionTier(sub?.subscriptionTier);
        const maxBranches = sub?.maxBranches ?? STOQWISE_PLAN_CONFIG[tier].maxBranches;
        const activeBranchCount = companyBranches.filter((b) => b.status === 'active').length;
        if (activeBranchCount >= maxBranches) {
          const upgradeHint =
            tier === 'pro'
              ? ` Upgrade to STOQWISE BUSINESS (₦${Number(sub?.businessPriceNgn ?? 15000).toLocaleString()}/month) to unlock up to ${STOQWISE_PLAN_CONFIG.business.maxBranches} branches.`
              : '';
          return res.status(403).json({
            error: `Branch limit reached: your ${STOQWISE_PLAN_CONFIG[tier].label} plan allows a maximum of ${maxBranches} active branches.${upgradeHint}`,
            limitReached: true,
            resource: 'branches',
            currentCount: activeBranchCount,
            maxAllowed: maxBranches,
            subscriptionTier: tier,
          });
        }
      }
    }

    const updated = await stoqwiseDb.updateBranch(req.params.id, updates, user.companyId);
    if (!updated) {
      return res.status(404).json({ error: 'Branch not found in your company account.' });
    }

    await stoqwiseDb.createAuditLog({
      companyId: user.companyId,
      userId: user.id,
      userName: user.fullName,
      action: 'BRANCH_UPDATED',
      entityType: 'BRANCH',
      entityId: updated.id,
      details: `Updated branch '${updated.name}' (${updated.code}).`,
    });

    return res.json({ branch: updated });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to update branch.');
  }
});

// Delete branch (Business owners / admins of the company)
app.delete('/api/branches/:id', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (user.role !== 'admin' && !user.permissions.canManageSettings) {
      return res.status(403).json({ error: 'Business owner / administrator access required to delete branch.' });
    }

    const result = await stoqwiseDb.deleteBranch(req.params.id, user.companyId, user.id, user.fullName);
    if (!result.success) {
      return res.status(400).json({ error: result.error || 'Failed to delete branch.' });
    }

    return res.json({ success: true, message: 'Branch deleted successfully.' });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to delete branch.');
  }
});

// ==========================================
// EMPLOYEES & PERMISSIONS
// ==========================================

app.get('/api/employees', requireAuth, async (req: Request, res: Response) => {
  try {
    const list = await stoqwiseDb.getUsers((req as any).companyId);
    return res.json({ employees: list });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load employees.');
  }
});

app.post('/api/employees', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const admin = (req as any).user as User;
    if (admin.role !== 'admin' && !admin.permissions.canManageEmployees) {
      return res.status(403).json({ error: 'Only administrators can create employee accounts.' });
    }

    const { fullName, username, email, firebaseIdToken, password, role, departmentId, branchId, permissions } = req.body;
    if (!fullName || !email || !password || !role) {
      return res.status(400).json({ error: 'Full name, email, password, and role are required.' });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const existing = await stoqwiseDb.getUserByEmail(cleanEmail);
    if (existing) {
      return res.status(409).json({ error: 'An employee with this email already exists.' });
    }

    // Backend plan limit enforcement (PRO: 3 workers, BUSINESS: 6 workers)
    const sub = (req as any).subscription as CompanySubscriptionInfo | undefined;
    const tier: SubscriptionTier = normalizeSubscriptionTier(sub?.subscriptionTier);
    const maxWorkers = sub?.maxWorkers ?? STOQWISE_PLAN_CONFIG[tier].maxWorkers;
    const activeWorkerCount = await stoqwiseDb.countActiveWorkers(admin.companyId);
    if (activeWorkerCount >= maxWorkers) {
      const upgradeHint =
        tier === 'pro'
          ? ` Upgrade to STOQWISE BUSINESS (₦${Number(sub?.businessPriceNgn ?? 15000).toLocaleString()}/month) to unlock up to ${STOQWISE_PLAN_CONFIG.business.maxWorkers} workers.`
          : '';
      return res.status(403).json({
        error: `Worker limit reached: your ${STOQWISE_PLAN_CONFIG[tier].label} plan allows a maximum of ${maxWorkers} active workers.${upgradeHint}`,
        limitReached: true,
        resource: 'workers',
        currentCount: activeWorkerCount,
        maxAllowed: maxWorkers,
        subscriptionTier: tier,
      });
    }

    if (!firebaseIdToken) {
      return res.status(400).json({ error: 'Please verify the employee email address via Firebase Authentication before creating the account.' });
    }

    await verifyFirebaseEmailIdToken(firebaseIdToken, cleanEmail);

    const defaultPerms: UserPermissions = {
      canRegister: permissions?.canRegister ?? (role === 'storekeeper' || role === 'clerk' || role === 'admin'),
      canEdit: permissions?.canEdit ?? (role === 'manager' || role === 'admin'),
      canCollect: permissions?.canCollect ?? true,
      canViewReports: permissions?.canViewReports ?? (role === 'manager' || role === 'admin' || role === 'auditor'),
      canAccessAllBranches: permissions?.canAccessAllBranches ?? (role === 'admin' || role === 'manager'),
      canManageEmployees: permissions?.canManageEmployees ?? role === 'admin',
      canManageSettings: permissions?.canManageSettings ?? role === 'admin',
    };

    const { hash, salt } = hashPassword(password);
    const created = await stoqwiseDb.createUser({
      id: `user_emp_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      companyId: admin.companyId,
      fullName: fullName.trim(),
      username: username ? String(username).trim() : undefined,
      email: cleanEmail,
      emailVerified: true,
      passwordHash: hash,
      salt,
      role: role as UserRole,
      departmentId,
      branchId,
      permissions: defaultPerms,
      status: 'active',
      createdAt: new Date().toISOString(),
    });

    await stoqwiseDb.createAuditLog({
      companyId: admin.companyId,
      userId: admin.id,
      userName: admin.fullName,
      action: 'EMPLOYEE_CREATED',
      entityType: 'USER',
      entityId: created.id,
      details: `Created employee '${created.fullName}' with role '${created.role}'`,
    });

    return res.json({ employee: created });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to create employee.');
  }
});

app.put('/api/employees/:id', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const admin = (req as any).user as User;
    if (admin.role !== 'admin' && !admin.permissions.canManageEmployees) {
      return res.status(403).json({ error: 'Administrator access required to update employees.' });
    }

    const updates: any = { ...req.body };
    if (updates.newPassword) {
      const { hash, salt } = hashPassword(updates.newPassword);
      updates.passwordHash = hash;
      updates.salt = salt;
      delete updates.newPassword;
    }

    if (updates.status === 'active') {
      const companyUsers = await stoqwiseDb.getUsers(admin.companyId);
      const target = companyUsers.find((u) => u.id === req.params.id);
      if (target && target.status !== 'active') {
        const sub = (req as any).subscription as CompanySubscriptionInfo | undefined;
        const tier: SubscriptionTier = normalizeSubscriptionTier(sub?.subscriptionTier);
        const maxWorkers = sub?.maxWorkers ?? STOQWISE_PLAN_CONFIG[tier].maxWorkers;
        const activeWorkerCount = companyUsers.filter((u) => u.status === 'active').length;
        if (activeWorkerCount >= maxWorkers) {
          const upgradeHint =
            tier === 'pro'
              ? ` Upgrade to STOQWISE BUSINESS (₦${Number(sub?.businessPriceNgn ?? 15000).toLocaleString()}/month) to unlock up to ${STOQWISE_PLAN_CONFIG.business.maxWorkers} workers.`
              : '';
          return res.status(403).json({
            error: `Worker limit reached: your ${STOQWISE_PLAN_CONFIG[tier].label} plan allows a maximum of ${maxWorkers} active workers.${upgradeHint}`,
            limitReached: true,
            resource: 'workers',
            currentCount: activeWorkerCount,
            maxAllowed: maxWorkers,
            subscriptionTier: tier,
          });
        }
      }
    }

    const updated = await stoqwiseDb.updateUser(req.params.id, updates, admin.companyId);
    if (!updated) {
      return res.status(404).json({ error: 'Employee not found in your company.' });
    }
    return res.json({ employee: updated });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to update employee.');
  }
});

app.delete('/api/employees/:id', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const admin = (req as any).user as User;
    if (admin.role !== 'admin' && !admin.permissions.canManageEmployees) {
      return res.status(403).json({ error: 'Only company owners and administrators can delete employees.' });
    }

    const employeeId = req.params.id;
    if (employeeId === admin.id) {
      return res.status(400).json({ error: 'You cannot delete your own company administrator/owner account.' });
    }

    const result = await stoqwiseDb.deleteEmployee(employeeId, admin.companyId, admin.id, admin.fullName);
    if (!result.success) {
      return res.status(400).json({ error: result.error || 'Failed to delete employee.' });
    }

    return res.json({
      success: true,
      message: 'Employee has been deleted and their access revoked immediately.',
    });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to delete employee.');
  }
});

// ==========================================
// CONSIGNMENT & PARCEL MANAGEMENT
// ==========================================

app.get('/api/consignments', requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const { branchId, search, status, limit, offset } = req.query;

    let effectiveBranch = branchId as string | undefined;
    if (!user.permissions.canAccessAllBranches && user.branchId) {
      effectiveBranch = user.branchId;
    }

    const parsedLimit = limit !== undefined && !isNaN(Number(limit)) ? Math.max(1, Number(limit)) : undefined;
    const parsedOffset = offset !== undefined && !isNaN(Number(offset)) ? Math.max(0, Number(offset)) : undefined;

    const list = await stoqwiseDb.getConsignments(user.companyId, {
      branchId: effectiveBranch,
      search: search as string,
      status: status as string,
      limit: parsedLimit,
      offset: parsedOffset,
    });

    return res.json({ consignments: list, hasMore: parsedLimit ? list.length === Math.min(500, parsedLimit) : false });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to fetch consignments.');
  }
});

// Incoming Parcels for Destination Branch (MUST be registered BEFORE /api/consignments/:id)
app.get('/api/consignments/incoming', requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const branchId = (req.query.branchId as string) || (user.permissions.canAccessAllBranches ? 'all' : user.branchId);
    const list = await stoqwiseDb.getIncomingConsignments(user.companyId, branchId);
    return res.json({ incoming: list });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load incoming consignments.');
  }
});

app.get('/api/consignments/:id', requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  try {
    const companyId = (req as any).companyId as string;
    const item = await stoqwiseDb.getConsignmentById(req.params.id, companyId);
    if (!item) return res.status(404).json({ error: 'Consignment not found.' });

    const cols = await stoqwiseDb.getCollections(companyId, item.id);
    const dmgs = await stoqwiseDb.getDamageReports(companyId, item.id);

    return res.json({ consignment: item, collections: cols, damageReports: dmgs });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to fetch consignment details.');
  }
});

app.post('/api/consignments', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!user.permissions.canRegister) {
      return res.status(403).json({ error: 'You do not have permission to register consignments.' });
    }

    const {
      fromCity,
      toCity,
      senderName,
      senderPhone,
      receiverName,
      receiverPhone,
      driverName,
      driverPhone,
      vehicleNumber,
      branchId,
      originBranchId,
      destinationBranchId,
      departmentId,
      parcelCount,
      storageLocation,
      description,
      photos,
      customCode,
      isDamaged,
      damageNotes,
      damagePhotos,
      receivedAt,
      waybillPaymentStatus,
      waybillPrice,
      storekeepingPaymentStatus,
      storekeepingPrice,
      saveDriverToFleet,
    } = req.body;

    const targetBranch = branchId || user.branchId || '';

    const validWaybillStatus =
      waybillPaymentStatus === 'paid' || waybillPaymentStatus === 'not_paid' ? waybillPaymentStatus : undefined;
    const parsedWaybillPrice =
      validWaybillStatus &&
      waybillPrice !== undefined &&
      waybillPrice !== null &&
      waybillPrice !== '' &&
      !isNaN(Number(waybillPrice)) &&
      Number(waybillPrice) >= 0
        ? Number(waybillPrice)
        : undefined;

    const validStorekeepingStatus =
      storekeepingPaymentStatus === 'paid' || storekeepingPaymentStatus === 'not_paid'
        ? storekeepingPaymentStatus
        : undefined;
    const parsedStorekeepingPrice =
      validStorekeepingStatus &&
      storekeepingPrice !== undefined &&
      storekeepingPrice !== null &&
      storekeepingPrice !== '' &&
      !isNaN(Number(storekeepingPrice)) &&
      Number(storekeepingPrice) >= 0
        ? Number(storekeepingPrice)
        : undefined;

    const clientOpId = typeof req.body?.clientOpId === 'string' ? req.body.clientOpId.trim().slice(0, 120) : '';
    const result = await runIdempotentConsignmentCreate(user.companyId, clientOpId, () =>
      stoqwiseDb.createConsignment({
        companyId: user.companyId,
        fromCity: fromCity ? String(fromCity).trim() : undefined,
        toCity: toCity ? String(toCity).trim() : undefined,
        senderName: senderName ? senderName.trim() : 'Walk-in Consignor',
        senderPhone: senderPhone ? senderPhone.trim() : '',
        receiverName: receiverName ? receiverName.trim() : 'Unspecified Receiver',
        receiverPhone: receiverPhone ? receiverPhone.trim() : '',
        driverName: driverName ? String(driverName).trim() : '',
        driverPhone: driverPhone ? String(driverPhone).trim() : '',
        vehicleNumber: vehicleNumber ? String(vehicleNumber).trim().toUpperCase() : '',
        branchId: targetBranch,
        originBranchId: originBranchId || targetBranch,
        destinationBranchId: destinationBranchId || undefined,
        departmentId: departmentId || user.departmentId,
        registeredByUserId: user.id,
        registeredByName: user.fullName,
        parcelCount: Math.max(1, parseInt(parcelCount, 10) || 1),
        storageLocation: storageLocation ? storageLocation.trim() : 'Storehouse Floor',
        description: description || '',
        photos: photos || [],
        customCode:
          typeof customCode === 'string' && !customCode.trim().toUpperCase().startsWith('TEMP-')
            ? customCode
            : undefined,
        isDamaged: !!isDamaged,
        damageNotes: damageNotes || '',
        damagePhotos: damagePhotos || [],
        status: isDamaged ? 'damaged' : 'in_storage',
        receivedAt: receivedAt || new Date().toISOString(),
        waybillPaymentStatus: validWaybillStatus,
        waybillPrice: parsedWaybillPrice,
        storekeepingPaymentStatus: validStorekeepingStatus,
        storekeepingPrice: parsedStorekeepingPrice,
        saveDriverToFleet: saveDriverToFleet !== false,
      })
    );

    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }

    if (result.consignment) {
      void smsGateAppEngine
        .handleParcelRegistration({
          companyId: user.companyId,
          consignment: result.consignment,
        })
        .catch((smsErr) => {
          console.error('[STOQWISE Android SMS Gateway] Registration SMS dispatch error:', smsErr);
        });
    }

    return res.json({
      success: true,
      consignment: result.consignment,
      driver: result.driver,
      vehicle: result.vehicle,
    });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to register consignment.');
  }
});

app.put('/api/consignments/:id', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!user.permissions.canEdit) {
      return res.status(403).json({ error: 'You do not have permission to edit consignment records.' });
    }

    const result = await stoqwiseDb.updateConsignment(
      req.params.id,
      user.companyId,
      req.body,
      user.id,
      user.fullName
    );

    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }

    return res.json({ success: true, consignment: result.consignment });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to update consignment.');
  }
});

app.delete('/api/consignments/:id', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!user.permissions.canEdit && !user.permissions.canRegister && user.role !== 'admin' && user.role !== 'manager') {
      return res.status(403).json({ error: 'You do not have permission to delete consignments.' });
    }

    const result = await stoqwiseDb.deleteConsignment(req.params.id, user.companyId, user.id, user.fullName);
    if (!result.success) {
      return res.status(404).json({ error: result.error || 'Consignment not found.' });
    }

    return res.json({ success: true, message: 'Consignment deleted permanently.' });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to delete consignment.');
  }
});

app.post('/api/consignments/:id/collect', requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!user.permissions.canCollect) {
      return res.status(403).json({ error: 'You do not have permission to record parcel collections.' });
    }

    const {
      quantity,
      collectorName,
      collectorPhone,
      collectorIdType,
      notes,
      waybillAmountPaid,
      storekeepingAmountPaid,
      markWaybillPaid,
      markStorekeepingPaid,
    } = req.body;
    const parsedQty = parseInt(quantity, 10);
    if (!parsedQty || parsedQty <= 0) {
      return res.status(400).json({ error: 'Valid collection quantity is required.' });
    }

    const result = await stoqwiseDb.recordCollection({
      companyId: user.companyId,
      consignmentId: req.params.id,
      quantity: parsedQty,
      collectorName,
      collectorPhone,
      collectorIdType,
      notes,
      waybillAmountPaid:
        waybillAmountPaid !== undefined && waybillAmountPaid !== '' && !isNaN(Number(waybillAmountPaid))
          ? Number(waybillAmountPaid)
          : undefined,
      storekeepingAmountPaid:
        storekeepingAmountPaid !== undefined && storekeepingAmountPaid !== '' && !isNaN(Number(storekeepingAmountPaid))
          ? Number(storekeepingAmountPaid)
          : undefined,
      markWaybillPaid: !!markWaybillPaid,
      markStorekeepingPaid: !!markStorekeepingPaid,
      collectedByUserId: user.id,
      collectedByName: user.fullName,
      branchId: user.branchId || '',
    });

    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }

    return res.json({
      success: true,
      collection: result.collection,
      consignment: result.consignment,
    });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to record collection.');
  }
});

app.post('/api/consignments/:id/damage', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const { description, severity, photos } = req.body;

    if (!description) {
      return res.status(400).json({ error: 'Damage description is required.' });
    }

    const result = await stoqwiseDb.recordDamage({
      companyId: user.companyId,
      consignmentId: req.params.id,
      description,
      severity: severity || 'moderate',
      photos: photos || [],
      reportedByUserId: user.id,
      reportedByName: user.fullName,
      branchId: user.branchId || '',
    });

    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }

    return res.json({
      success: true,
      report: result.report,
      consignment: result.consignment,
    });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to record damage report.');
  }
});

// ==========================================
// DRIVERS, VEHICLES, RECEIVERS HISTORY
// ==========================================

app.get('/api/drivers/lookup', requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  try {
    const companyId = (req as any).companyId as string;
    const motorNumber = String(req.query.motorNumber || '');
    const result = await stoqwiseDb.lookupDriverByMotorNumber(companyId, motorNumber);
    return res.json(result);
  } catch (err) {
    return handleRouteError(res, err, 'Failed to look up driver by motor number.');
  }
});

app.get('/api/drivers', requireAuth, async (req: Request, res: Response) => {
  try {
    const drivers = await stoqwiseDb.getDrivers((req as any).companyId);
    return res.json({ drivers });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load drivers.');
  }
});

app.post('/api/drivers', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const { fullName, phoneNumber, motorNumber } = req.body;
    if (!fullName?.trim() || !phoneNumber?.trim() || !motorNumber?.trim()) {
      return res.status(400).json({
        error: "Driver's name, phone number, and motor number are required.",
      });
    }
    const { driver, vehicle } = await stoqwiseDb.registerCompanyDriver(user.companyId, {
      fullName,
      phoneNumber,
      motorNumber,
    });
    return res.json({ success: true, driver, vehicle });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to create driver.');
  }
});

app.put('/api/drivers/:id', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const { fullName, phoneNumber, motorNumber } = req.body;
    if (!fullName?.trim() || !phoneNumber?.trim()) {
      return res.status(400).json({
        error: "Driver's name and phone number are required.",
      });
    }
    const driver = await stoqwiseDb.updateCompanyDriver(user.companyId, req.params.id, {
      fullName,
      phoneNumber,
      motorNumber,
    });
    return res.json({ success: true, driver });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to update driver.');
  }
});

app.get('/api/drivers/:id/history', requireAuth, async (req: Request, res: Response) => {
  try {
    const history = await stoqwiseDb.getDriverHistory((req as any).companyId, req.params.id);
    return res.json({ history });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to fetch driver history.');
  }
});

app.get('/api/vehicles', requireAuth, async (req: Request, res: Response) => {
  try {
    const vehicles = await stoqwiseDb.getVehicles((req as any).companyId);
    return res.json({ vehicles });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load vehicles.');
  }
});

app.post('/api/vehicles', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const { vehicleNumber, driverId, vehicleType } = req.body;
    if (!vehicleNumber) {
      return res.status(400).json({ error: 'Vehicle number/plate is required.' });
    }
    const v = await stoqwiseDb.findOrCreateVehicle(user.companyId, vehicleNumber, driverId, vehicleType);
    return res.json({ success: true, vehicle: v });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to register vehicle.');
  }
});

app.get('/api/vehicles/:number/history', requireAuth, async (req: Request, res: Response) => {
  try {
    const vNum = req.params.number.trim().toUpperCase();
    const list = (await stoqwiseDb.getConsignments((req as any).companyId)).filter(
      (c) => c.vehicleNumber && c.vehicleNumber.toUpperCase() === vNum
    );
    return res.json({
      history: {
        vehicleNumber: vNum,
        totalConsignments: list.length,
        totalParcels: list.reduce((s, c) => s + c.parcelCount, 0),
        damagedCount: list.filter((c) => c.isDamaged).length,
        consignments: list,
      },
    });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load vehicle history.');
  }
});

app.get('/api/receivers/:identifier/history', requireAuth, async (req: Request, res: Response) => {
  try {
    const history = await stoqwiseDb.getReceiverHistory((req as any).companyId, req.params.identifier);
    return res.json({ history });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load receiver history.');
  }
});

// ==========================================
// DASHBOARD STATISTICS & REPORTS
// ==========================================

app.get('/api/statistics', requireAuth, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const branchId = user.permissions.canAccessAllBranches ? (req.query.branchId as string) : user.branchId;
    const stats = await stoqwiseDb.getOperationalStatistics(user.companyId, branchId);
    return res.json({ statistics: stats });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to compute operational statistics.');
  }
});

app.get('/api/audit-logs', requireAuth, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (user.role !== 'admin' && user.role !== 'auditor') {
      return res.status(403).json({ error: 'Audit log access restricted to administrators and auditors.' });
    }
    const logs = await stoqwiseDb.getAuditLogs(user.companyId, 200);
    return res.json({ auditLogs: logs });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to fetch audit logs.');
  }
});

app.get('/api/reports/daily-summary', requireAuth, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const requestedBranch = req.query.branchId ? String(req.query.branchId) : 'all';
    const effectiveBranch = !user.permissions.canAccessAllBranches && user.branchId ? user.branchId : requestedBranch;

    const [stats, allConsignments] = await Promise.all([
      stoqwiseDb.getOperationalStatistics(user.companyId, effectiveBranch === 'all' ? undefined : effectiveBranch),
      stoqwiseDb.getConsignments(user.companyId, {
        branchId: effectiveBranch === 'all' ? undefined : effectiveBranch,
      }),
    ]);

    const calculatedStorage = allConsignments.reduce((sum, c) => sum + c.remainingCount, 0);
    const calculatedCollected = allConsignments.reduce((sum, c) => sum + c.collectedCount, 0);
    const totalParcelsExpected = allConsignments.reduce((sum, c) => sum + c.parcelCount, 0);

    let discrepanciesNote: string | undefined;
    if (calculatedStorage + calculatedCollected !== totalParcelsExpected) {
      discrepanciesNote = `Discrepancy detected: Stored (${calculatedStorage}) + Collected (${calculatedCollected}) does not equal Total Registered (${totalParcelsExpected}). Immediate audit recommended.`;
    }

    return res.json({
      date: new Date().toISOString().split('T')[0],
      stats,
      discrepanciesNote,
      consignments: allConsignments.slice(0, 50),
    });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to generate daily summary.');
  }
});

// ==========================================
// AI WAYBILL SCANNER (GEMINI VISION)
// ==========================================

const CONSIGNMENT_IDEMPOTENCY_TTL_MS = 15 * 60 * 1000;
type ConsignmentCreateResult = Awaited<ReturnType<typeof stoqwiseDb.createConsignment>>;
const consignmentIdempotencyDone = new Map<string, { expiresAt: number; result: ConsignmentCreateResult }>();
const consignmentIdempotencyInFlight = new Map<string, Promise<ConsignmentCreateResult>>();

async function runIdempotentConsignmentCreate(
  companyId: string,
  clientOpId: string | undefined,
  factory: () => Promise<ConsignmentCreateResult>
): Promise<ConsignmentCreateResult> {
  const cleanOpId = (clientOpId || '').trim();
  if (!cleanOpId) {
    return factory();
  }
  const cacheKey = `${companyId}:${cleanOpId}`;
  const now = Date.now();
  const cached = consignmentIdempotencyDone.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.result;
  }
  if (cached) {
    consignmentIdempotencyDone.delete(cacheKey);
  }
  const existingFlight = consignmentIdempotencyInFlight.get(cacheKey);
  if (existingFlight) {
    return existingFlight;
  }

  const promise = factory()
    .then((result) => {
      if (result.success) {
        if (consignmentIdempotencyDone.size >= 500) {
          const oldest = consignmentIdempotencyDone.keys().next().value;
          if (oldest) consignmentIdempotencyDone.delete(oldest);
        }
        consignmentIdempotencyDone.set(cacheKey, {
          expiresAt: Date.now() + CONSIGNMENT_IDEMPOTENCY_TTL_MS,
          result,
        });
      }
      return result;
    })
    .finally(() => {
      consignmentIdempotencyInFlight.delete(cacheKey);
    });

  consignmentIdempotencyInFlight.set(cacheKey, promise);
  return promise;
}

// ==========================================
// WAYBILL SCANNER (STOQWISE SCANCORE V2)
// ==========================================

const WAYBILL_CONTEXT_TTL_MS = 5 * 60 * 1000;
const WAYBILL_CONTEXT_MAX_ENTRIES = 500;
const waybillCompanyContextCache = new Map<string, { expiresAt: number; ctx: ScanCompanyContext }>();

async function getWaybillCompanyContext(company: Company): Promise<ScanCompanyContext> {
  const now = Date.now();
  const cached = waybillCompanyContextCache.get(company.id);
  if (cached && cached.expiresAt > now) {
    return cached.ctx;
  }

  let branches: Branch[] = [];
  try {
    branches = await stoqwiseDb.getBranches(company.id);
  } catch {
    branches = [];
  }

  const phoneSet = new Set<string>();
  const addPhone = (raw?: string | null) => {
    const trimmed = String(raw || '').trim();
    if (trimmed) phoneSet.add(trimmed);
  };
  addPhone(company.contactPhone);
  for (const branch of branches) addPhone(branch.phone);

  const citySet = new Set<string>();
  const addCity = (raw?: string | null) => {
    const trimmed = String(raw || '').trim();
    if (trimmed && citySet.size < 30) citySet.add(trimmed);
  };
  addCity(company.state);
  for (const branch of branches) {
    addCity(branch.state);
    addCity(branch.name);
  }

  const ctx: ScanCompanyContext = {
    companyName: company.name?.trim() || undefined,
    companyPhones: Array.from(phoneSet),
    branchCities: Array.from(citySet),
  };

  if (waybillCompanyContextCache.size >= WAYBILL_CONTEXT_MAX_ENTRIES) {
    const oldestKey = waybillCompanyContextCache.keys().next().value;
    if (oldestKey) waybillCompanyContextCache.delete(oldestKey);
  }
  waybillCompanyContextCache.set(company.id, { expiresAt: now + WAYBILL_CONTEXT_TTL_MS, ctx });
  return ctx;
}

const VALID_SCAN_CONDITIONS = new Set<ScanImageCondition>([
  'clear',
  'dim',
  'shadowed',
  'blurry',
  'low_contrast',
  'noisy',
]);

app.post(
  '/api/waybill-scan/v2',
  requireScanAuth,
  requireActiveSubscription,
  express.raw({
    type: ['image/*', 'application/octet-stream'],
    limit: MAX_SCANCORE_BYTES,
  }),
  async (req: Request, res: Response) => {
    try {
      const user = (req as any).user as User;
      const company: Company | undefined = (req as any).company ?? (await stoqwiseDb.getCompany(user.companyId));
      if (!company) {
        return res.status(404).json({ error: 'Company account not found.' });
      }
      if (company.aiScannerEnabled === false) {
        return res.status(403).json({
          error: 'Waybill scanner is currently disabled for your company. Contact STOQWISE support to enable it.',
        });
      }

      const imageBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const headerMime =
        typeof req.headers['content-type'] === 'string'
          ? req.headers['content-type'].split(';')[0].trim()
          : undefined;
      const rawCond = String(req.headers['x-scan-condition'] || '').trim().toLowerCase() as ScanImageCondition;
      const imageCondition: ScanImageCondition = VALID_SCAN_CONDITIONS.has(rawCond) ? rawCond : 'clear';
      const forceVerify = String(req.headers['x-scan-verify'] || '').trim() === '1';
      const isRotatedPass = String(req.headers['x-scan-pass'] || '').trim().toLowerCase() === 'rotated';
      const bypassCache = String(req.headers['x-scan-bypass-cache'] || '').trim() === '1';
      const companyContext = await getWaybillCompanyContext(company);

      const result = await scanWaybillBuffer({
        companyId: user.companyId,
        imageBuffer,
        headerMimeType: headerMime,
        imageCondition,
        forceVerify,
        isRotatedPass,
        bypassCache,
        companyContext,
      });

      if (!result.ok) {
        return res.status(result.status).json({ error: result.error });
      }

      void stoqwiseDb
        .createAuditLog({
          companyId: user.companyId,
          userId: user.id,
          userName: user.fullName,
          action: 'AI_WAYBILL_SCANNED',
          entityType: 'CONSIGNMENT',
          entityId: user.companyId,
          details: `ScanCore v2 (${result.payload.model}, passes=${result.payload.passesCompleted}, verified=${result.payload.verified}, conf=${result.payload.confidence}, fields=${result.payload.populatedCount}, cached=${result.payload.cached}, aiMs=${result.payload.aiMs}, totalMs=${result.payload.serverTotalMs ?? result.payload.aiMs})`,
        })
        .catch(() => {});

      return res.json(result.payload);
    } catch (err) {
      return handleRouteError(res, err, 'Failed to scan waybill photograph.');
    }
  }
);

// ==========================================
// OFFLINE BATCH SYNCHRONIZATION
// ==========================================

app.post('/api/sync/batch', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const { operations } = req.body;

    if (!Array.isArray(operations) || operations.length === 0) {
      return res.json({ success: true, processedCount: 0, results: [], resolvedIdMap: {} });
    }

    const results: any[] = [];
    const localIdMap = new Map<string, string>();
    const localCodeMap = new Map<string, string>();

    const resolveTargetId = (rawId?: string): string => {
      const s = String(rawId || '').trim();
      if (!s) return '';
      return localIdMap.get(s) || s;
    };

    for (const op of operations) {
      try {
        const { clientOpId, opType, payload } = op;

        if (opType === 'create_consignment') {
          const validWaybillStatus =
            payload?.waybillPaymentStatus === 'paid' || payload?.waybillPaymentStatus === 'not_paid'
              ? payload.waybillPaymentStatus
              : undefined;
          const validStorekeepingStatus =
            payload?.storekeepingPaymentStatus === 'paid' || payload?.storekeepingPaymentStatus === 'not_paid'
              ? payload.storekeepingPaymentStatus
              : undefined;

          const {
            localId: _localId,
            localTempCode: rawLocalTempCode,
            tempId: _tempId,
            code: _ignoredCode,
            customCode: rawCustomCode,
            ...cleanCreatePayload
          } = payload || {};
          const safeCustomCode =
            typeof rawCustomCode === 'string' &&
            rawCustomCode.trim() &&
            !rawCustomCode.trim().toUpperCase().startsWith('TEMP-')
              ? rawCustomCode.trim().toUpperCase()
              : undefined;

          const createRes = await runIdempotentConsignmentCreate(
            user.companyId,
            typeof clientOpId === 'string' ? clientOpId : undefined,
            () =>
              stoqwiseDb.createConsignment({
                ...cleanCreatePayload,
                customCode: safeCustomCode,
                companyId: user.companyId,
                branchId: cleanCreatePayload?.branchId || user.branchId || '',
                originBranchId: cleanCreatePayload?.originBranchId || cleanCreatePayload?.branchId || user.branchId || undefined,
                registeredByUserId: user.id,
                registeredByName: user.fullName,
                driverName: cleanCreatePayload?.driverName ? String(cleanCreatePayload.driverName).trim() : '',
                driverPhone: cleanCreatePayload?.driverPhone ? String(cleanCreatePayload.driverPhone).trim() : '',
                vehicleNumber: cleanCreatePayload?.vehicleNumber ? String(cleanCreatePayload.vehicleNumber).trim().toUpperCase() : '',
                waybillPaymentStatus: validWaybillStatus,
                waybillPrice:
                  validWaybillStatus &&
                  cleanCreatePayload?.waybillPrice !== undefined &&
                  cleanCreatePayload?.waybillPrice !== null &&
                  cleanCreatePayload?.waybillPrice !== '' &&
                  !isNaN(Number(cleanCreatePayload.waybillPrice))
                    ? Number(cleanCreatePayload.waybillPrice)
                    : undefined,
                storekeepingPaymentStatus: validStorekeepingStatus,
                storekeepingPrice:
                  validStorekeepingStatus &&
                  cleanCreatePayload?.storekeepingPrice !== undefined &&
                  cleanCreatePayload?.storekeepingPrice !== null &&
                  cleanCreatePayload?.storekeepingPrice !== '' &&
                  !isNaN(Number(cleanCreatePayload.storekeepingPrice))
                    ? Number(cleanCreatePayload.storekeepingPrice)
                    : undefined,
              })
          );

          const localTempCode = typeof rawLocalTempCode === 'string' ? rawLocalTempCode.trim() : '';
          if (createRes.success && createRes.consignment) {
            const tempIds = [payload?.localId, payload?.tempId, op.id].filter(Boolean).map(String);
            for (const tid of tempIds) {
              localIdMap.set(tid, createRes.consignment.id);
            }
            if (localTempCode && createRes.consignment.code) {
              localCodeMap.set(localTempCode, createRes.consignment.code);
            }
            void smsGateAppEngine
              .handleParcelRegistration({
                companyId: user.companyId,
                consignment: createRes.consignment,
              })
              .catch((smsErr) => {
                console.error('[STOQWISE Android SMS Gateway] Sync registration SMS error:', smsErr);
              });
          }

          results.push({
            clientOpId,
            success: Boolean(createRes.success),
            status: createRes.success ? 'synced' : 'failed',
            consignment: createRes.consignment,
            resolvedId: createRes.consignment?.id,
            localTempCode: localTempCode || undefined,
            resolvedCode: createRes.consignment?.code,
            error: createRes.error,
          });
        } else if (opType === 'record_collection') {
          const targetConsignmentId = resolveTargetId(payload?.consignmentId);
          const colRes = await stoqwiseDb.recordCollection({
            ...payload,
            consignmentId: targetConsignmentId,
            companyId: user.companyId,
            collectedByUserId: user.id,
            collectedByName: user.fullName,
            branchId: payload?.branchId || user.branchId || '',
          });

          results.push({
            clientOpId,
            success: Boolean(colRes.success),
            status: colRes.success ? 'synced' : 'failed',
            collection: colRes.collection,
            consignment: colRes.consignment,
            error: colRes.error,
          });
        } else if (opType === 'record_damage') {
          const targetConsignmentId = resolveTargetId(payload?.consignmentId);
          const dmgRes = await stoqwiseDb.recordDamage({
            ...payload,
            consignmentId: targetConsignmentId,
            companyId: user.companyId,
            reportedByUserId: user.id,
            reportedByName: user.fullName,
            branchId: payload?.branchId || user.branchId || '',
          });

          results.push({
            clientOpId,
            success: Boolean(dmgRes.success),
            status: dmgRes.success ? 'synced' : 'failed',
            report: dmgRes.report,
            consignment: dmgRes.consignment,
            error: dmgRes.error,
          });
        } else if (opType === 'update_consignment') {
          const targetId = resolveTargetId(payload?.id);
          const updRes = await stoqwiseDb.updateConsignment(
            targetId,
            user.companyId,
            payload.updates,
            user.id,
            user.fullName
          );

          results.push({
            clientOpId,
            success: Boolean(updRes.success),
            status: updRes.success ? 'synced' : 'failed',
            consignment: updRes.consignment,
            error: updRes.error,
          });
        } else if (opType === 'delete_consignment') {
          const targetId = resolveTargetId(payload?.id);
          const delRes = await stoqwiseDb.deleteConsignment(
            targetId,
            user.companyId,
            user.id,
            user.fullName
          );
          results.push({
            clientOpId,
            success: Boolean(delRes.success),
            status: delRes.success ? 'synced' : 'failed',
            error: delRes.error,
          });
        } else {
          results.push({
            clientOpId,
            success: false,
            status: 'failed',
            error: `Unsupported sync opType: ${opType}`,
          });
        }
      } catch (opErr: any) {
        results.push({
          clientOpId: op.clientOpId,
          success: false,
          status: 'failed',
          error: opErr.message || 'Operation failed during sync',
        });
      }
    }

    const [freshConsignments, freshStats] = await Promise.all([
      stoqwiseDb.getConsignments(user.companyId, {
        branchId: !user.permissions.canAccessAllBranches && user.branchId ? user.branchId : undefined,
        limit: 150,
      }),
      stoqwiseDb.getOperationalStatistics(
        user.companyId,
        !user.permissions.canAccessAllBranches && user.branchId ? user.branchId : undefined
      ),
    ]);

    return res.json({
      success: true,
      processedCount: results.length,
      results,
      resolvedIdMap: Object.fromEntries(localIdMap),
      resolvedCodeMap: Object.fromEntries(localCodeMap),
      freshConsignments,
      freshStats,
    });
  } catch (err) {
    return handleRouteError(res, err, 'Batch sync failed.');
  }
});

// ==========================================
// WORLD SEARCH (NETWORK-WIDE WAYBILL IDENTIFICATION)
// ==========================================

app.get('/api/network/world-search', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const rawCode = ((req.query.code as string) || '').trim().toUpperCase();

    if (!rawCode || !isValidConsignmentCode(rawCode)) {
      return res.json({
        found: false,
        message: 'NO MATCHING WAYBILL FOUND',
      });
    }

    const result = await stoqwiseDb.worldSearchWaybill(rawCode, user.companyId, user.id, user.fullName);
    if (!result.found || !result.consignment) {
      return res.json({
        found: false,
        message: 'NO MATCHING WAYBILL FOUND',
      });
    }

    const c = result.consignment;
    return res.json({
      found: true,
      waybillCode: c.code,
      companyName: result.companyName || 'Not provided',
      companyCode: result.companyCode || 'Not provided',
      senderName: c.senderName && c.senderName.trim() ? c.senderName.trim() : 'Not provided',
      senderPhone: c.senderPhone && c.senderPhone.trim() ? c.senderPhone.trim() : 'Not provided',
      receiverName: c.receiverName && c.receiverName.trim() ? c.receiverName.trim() : 'Not provided',
      receiverPhone: c.receiverPhone && c.receiverPhone.trim() ? c.receiverPhone.trim() : 'Not provided',
      description: c.description && c.description.trim() ? c.description.trim() : 'Not provided',
      quantity:
        typeof c.parcelCount === 'number'
          ? c.parcelCount
          : typeof c.remainingCount === 'number'
          ? c.remainingCount
          : 'Not provided',
      parcelCount: c.parcelCount ?? 'Not provided',
      remainingCount: c.remainingCount ?? 'Not provided',
      collectedCount: c.collectedCount ?? 0,
      origin: c.fromCity && c.fromCity.trim() ? c.fromCity.trim() : 'Not provided',
      destination: c.toCity && c.toCity.trim() ? c.toCity.trim() : 'Not provided',
      fromCity: c.fromCity && c.fromCity.trim() ? c.fromCity.trim() : 'Not provided',
      toCity: c.toCity && c.toCity.trim() ? c.toCity.trim() : 'Not provided',
      photos: Array.isArray(c.photos) && c.photos.length > 0 ? c.photos : [],
      status: c.status || 'Not provided',
      storageLocation: c.storageLocation && c.storageLocation.trim() ? c.storageLocation.trim() : 'Not provided',
      driverName: c.driverName && c.driverName.trim() ? c.driverName.trim() : 'Not provided',
      driverPhone: c.driverPhone && c.driverPhone.trim() ? c.driverPhone.trim() : 'Not provided',
      vehicleNumber: c.vehicleNumber && c.vehicleNumber.trim() ? c.vehicleNumber.trim() : 'Not provided',
      isDamaged: !!c.isDamaged,
      damageNotes: c.damageNotes || '',
      createdAt: c.createdAt || 'Not provided',
      receivedAt: c.receivedAt || 'Not provided',
      dispatchedAt: c.dispatchedAt || null,
      arrivalConfirmedAt: c.arrivalConfirmedAt || null,
    });
  } catch (err) {
    return handleRouteError(res, err, 'Server error during World Search.');
  }
});

// Public Trial Configuration (for login/registration landing page without auth 401 errors)
app.get('/api/public/trial-config', async (_req: Request, res: Response) => {
  try {
    const settings = await stoqwiseDb.getPlatformSettings();
    return res.json({ success: true, trialDays: settings.trialDays });
  } catch (err) {
    return handleRouteError(res, err, 'Unable to load trial configuration.');
  }
});

// Storekeeper Physical Verification & Dispatch
app.post('/api/consignments/:id/verify-dispatch', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!user.permissions.canRegister && !user.permissions.canEdit) {
      return res.status(403).json({ error: 'Permission denied to verify and dispatch consignments.' });
    }

    const {
      driverName,
      driverPhone,
      vehicleNumber,
      originBranchId,
      destinationBranchId,
      description,
      parcelCount,
      senderName,
      senderPhone,
      receiverName,
      receiverPhone,
    } = req.body;

    if (!destinationBranchId) {
      return res.status(400).json({
        error: 'Destination branch is required.',
      });
    }

    const result = await stoqwiseDb.verifyAndDispatch(
      req.params.id,
      user.companyId,
      {
        driverName: driverName ? String(driverName).trim() : undefined,
        driverPhone: driverPhone ? String(driverPhone).trim() : undefined,
        vehicleNumber: vehicleNumber ? String(vehicleNumber).trim().toUpperCase() : undefined,
        originBranchId: originBranchId || user.branchId || '',
        destinationBranchId,
        description,
        parcelCount: parcelCount ? parseInt(parcelCount, 10) : undefined,
        senderName,
        senderPhone,
        receiverName,
        receiverPhone,
      },
      user.id,
      user.fullName
    );

    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }

    return res.json({ success: true, consignment: result.consignment });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to verify and dispatch consignment.');
  }
});

// Destination Branch Physical Arrival Confirmation & Storage Location
app.post('/api/consignments/:id/confirm-arrival', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const { storageLocation, destinationBranchId, isDamaged, damageNotes } = req.body;

    if (!storageLocation || !storageLocation.trim()) {
      return res.status(400).json({ error: 'Storage shelf or bay location is required upon arrival.' });
    }

    const result = await stoqwiseDb.confirmArrivalAndStore(
      req.params.id,
      user.companyId,
      {
        storageLocation: storageLocation.trim(),
        destinationBranchId: destinationBranchId || user.branchId || '',
        isDamaged: !!isDamaged,
        damageNotes: damageNotes || '',
      },
      user.id,
      user.fullName
    );

    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }

    return res.json({ success: true, consignment: result.consignment });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to confirm arrival.');
  }
});

// Missing Parcel Reports
app.get('/api/missing-reports', requireAuth, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const branchId = user.permissions.canAccessAllBranches ? (req.query.branchId as string) : user.branchId;
    const reports = await stoqwiseDb.getMissingReports(user.companyId, branchId);
    return res.json({ missingReports: reports });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load missing parcel reports.');
  }
});

app.post('/api/missing-reports', requireAuth, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const { consignmentCode, missingCount, lastKnownLocation, notes, branchId } = req.body;

    if (!consignmentCode) {
      return res.status(400).json({ error: 'Consignment code is required.' });
    }

    let resolvedBranchId = branchId || user.branchId || '';
    if (!resolvedBranchId) {
      const companyBranches = await stoqwiseDb.getBranches(user.companyId);
      resolvedBranchId = companyBranches[0]?.id || '';
    }

    const report = await stoqwiseDb.createMissingReport({
      companyId: user.companyId,
      branchId: resolvedBranchId,
      consignmentCode: consignmentCode.trim().toUpperCase(),
      reportedByUserId: user.id,
      reportedByName: user.fullName,
      missingCount: Math.max(1, Number(missingCount) || 1),
      lastKnownLocation: lastKnownLocation || 'Unknown Shelf',
      investigationStatus: 'investigating',
      notes: notes || '',
    });

    await stoqwiseDb.createAuditLog({
      companyId: user.companyId,
      userId: user.id,
      userName: user.fullName,
      action: 'MISSING_PARCEL_REPORTED',
      entityType: 'MISSING_REPORT',
      entityId: report.id,
      details: `Reported missing parcel for code ${report.consignmentCode} (${report.missingCount} qty)`,
    });

    return res.json({ success: true, report });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to submit missing parcel report.');
  }
});

app.put('/api/missing-reports/:id', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const updated = await stoqwiseDb.updateMissingReport(req.params.id, user.companyId, req.body);
    if (!updated) return res.status(404).json({ error: 'Report not found' });
    return res.json({ success: true, report: updated });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to update missing parcel report.');
  }
});

// ==========================================
// SUBSCRIPTION, BILLING & EXCEL EXPORT ROUTES
// ==========================================

app.get('/api/subscription/status', requireAuth, async (req: Request, res: Response) => {
  try {
    const companyId = (req as any).companyId as string;
    const [subscription, paymentDetails, payments] = await Promise.all([
      stoqwiseDb.getCompanySubscriptionInfo(companyId),
      stoqwiseDb.getPaymentReceivingDetails(false),
      stoqwiseDb.getCompanySubscriptionPayments(companyId),
    ]);
    return res.json({ success: true, subscription, paymentDetails, payments });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load subscription status.');
  }
});

app.get('/api/subscription/payment-details', requireAuth, async (_req: Request, res: Response) => {
  try {
    const paymentDetails = await stoqwiseDb.getPaymentReceivingDetails(false);
    return res.json({ success: true, paymentDetails });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load payment receiving details.');
  }
});

app.get('/api/subscription/payments', requireAuth, async (req: Request, res: Response) => {
  try {
    const payments = await stoqwiseDb.getCompanySubscriptionPayments((req as any).companyId);
    return res.json({ success: true, payments });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load subscription payment history.');
  }
});

app.post('/api/subscription/payments', requireAuth, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const { transferReference, evidenceImage, notes, billingCycle, planTier } = req.body;
    if (!evidenceImage || typeof evidenceImage !== 'string' || !evidenceImage.trim()) {
      return res.status(400).json({ error: 'Payment evidence screenshot or receipt is required.' });
    }
    const cleanImg = evidenceImage.trim();
    if (!cleanImg.startsWith('data:image/') && !cleanImg.startsWith('https://')) {
      return res.status(400).json({ error: 'Invalid payment evidence format. Upload a valid screenshot image.' });
    }

    const cycle: 'monthly' | 'annual' = billingCycle === 'annual' ? 'annual' : 'monthly';
    const tier: SubscriptionTier = normalizeSubscriptionTier(planTier);
    const payment = await stoqwiseDb.submitSubscriptionPayment({
      companyId: user.companyId,
      userId: user.id,
      userName: user.fullName,
      planTier: tier,
      billingCycle: cycle,
      transferReference,
      evidenceImage: cleanImg,
      notes,
    });

    return res.json({
      success: true,
      payment,
      message: `Payment evidence for ${payment.planName} submitted and marked Pending Review. Your subscription activates once approved by STOQWISE.`,
    });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to submit payment evidence.');
  }
});

// ==========================================
// IN-APP COMPANY NOTIFICATIONS ROUTES
// ==========================================

app.get('/api/notifications', requireAuth, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const result = await stoqwiseDb.getCompanyNotifications(user.companyId, user.id);
    return res.json({ success: true, ...result });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load company notifications.');
  }
});

app.post('/api/notifications/read-all', requireAuth, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const markedCount = await stoqwiseDb.markAllNotificationsRead(user.companyId, user.id);
    return res.json({ success: true, markedCount });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to mark notifications as read.');
  }
});

app.post('/api/notifications/:id/read', requireAuth, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    await stoqwiseDb.markNotificationRead(req.params.id, user.companyId, user.id);
    return res.json({ success: true });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to mark notification as read.');
  }
});

app.post('/api/notifications/:id/unread', requireAuth, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    await stoqwiseDb.markNotificationUnread(req.params.id, user.companyId, user.id);
    return res.json({ success: true });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to mark notification as unread.');
  }
});

app.delete('/api/notifications/:id', requireAuth, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    await stoqwiseDb.deleteUserNotification(req.params.id, user.companyId, user.id);
    return res.json({ success: true });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to delete notification.');
  }
});

app.get('/api/exports/consignments', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const scopeParam = String(req.query.scope || 'all');
    const scope: 'all' | 'selected' | 'date_range' =
      scopeParam === 'selected' ? 'selected' : scopeParam === 'date_range' ? 'date_range' : 'all';

    const idsRaw = String(req.query.ids || '').trim();
    const selectedIds = idsRaw ? idsRaw.split(',').map((s) => s.trim()).filter(Boolean) : [];
    const dateFrom = String(req.query.dateFrom || '').trim();
    const dateTo = String(req.query.dateTo || '').trim();

    if (scope === 'selected' && selectedIds.length === 0) {
      return res.status(400).json({ error: 'Select at least one parcel record to export.' });
    }

    const exportData = await stoqwiseDb.getExportConsignmentsData({
      companyId: user.companyId,
      scope,
      selectedIds,
      dateFrom,
      dateTo,
    });

    await stoqwiseDb.createAuditLog({
      companyId: user.companyId,
      userId: user.id,
      userName: user.fullName,
      action: 'EXCEL_EXPORT_GENERATED',
      entityType: 'EXPORT',
      entityId: scope,
      newValue: `${exportData.rows.length} record(s)`,
      details: `Exported ${exportData.rows.length} consignment record(s) to Excel (scope: ${scope}).`,
    });

    return res.json({ success: true, ...exportData });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to generate Excel export dataset.');
  }
});

// ==========================================
// USER REFERRAL PORTAL & PUBLIC VALIDATION ROUTES
// ==========================================

app.get('/api/public/referrals/validate', async (req: Request, res: Response) => {
  try {
    const code = String(req.query.code || '').trim().toUpperCase();
    if (!code) {
      return res.status(400).json({ success: false, valid: false, error: 'Referral code is required.' });
    }
    const result = await stoqwiseDb.validateReferralCodePublic(code);
    if (!result.valid) {
      return res.status(404).json({
        success: false,
        valid: false,
        error: 'This referral code is invalid or not yet approved. Clear the referral code field to register without a referral.',
      });
    }
    return res.json({
      success: true,
      valid: true,
      referralCode: result.referralCode,
      referrerUsername: result.referrerUsername,
    });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to validate referral code.');
  }
});

app.get('/api/referrals/check-username', requireAuth, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const username = String(req.query.username || '');
    const result = await stoqwiseDb.checkReferrerUsernameAvailability(username, user.id);
    return res.json({ success: true, ...result });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to check STOQWISE username availability.');
  }
});

app.get('/api/referrals/me', requireAuth, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const dashboard = await stoqwiseDb.getReferrerDashboardForUser(user.id);
    return res.json({ success: true, ...dashboard });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load referral portal dashboard.');
  }
});

app.post('/api/referrals/apply', requireAuth, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const {
      stoqwiseUsername,
      fullLegalName,
      phoneNumber,
      bankName,
      bankAccountName,
      bankAccountNumber,
      acceptedTerms,
    } = req.body;
    const referrer = await stoqwiseDb.applyAsReferrer({
      userId: user.id,
      stoqwiseUsername: String(stoqwiseUsername || user.username || ''),
      fullLegalName,
      phoneNumber,
      bankName,
      bankAccountName,
      bankAccountNumber,
      acceptedTerms: !!acceptedTerms,
    });

    await stoqwiseDb.createAuditLog({
      companyId: user.companyId,
      userId: user.id,
      userName: user.fullName,
      action: 'REFERRAL_APPLICATION_SUBMITTED',
      entityType: 'REFERRER',
      entityId: referrer.id,
      newValue: `@${referrer.stoqwiseUsername}`,
      details: `Submitted referral partner application under STOQWISE username @${referrer.stoqwiseUsername}.`,
    });

    return res.json({ success: true, referrer });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to submit referral application.');
  }
});

// ==========================================
// PRIVATE PLATFORM OWNER ADMIN ROUTES
// ==========================================

app.get('/api/admin/auth/status', async (_req: Request, res: Response) => {
  try {
    const status = await stoqwiseDb.getAdminAuthStatus();
    return res.json({ success: true, ...status });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to check admin setup status.');
  }
});

app.post('/api/admin/auth/setup', async (req: Request, res: Response) => {
  try {
    const { password, confirmPassword, setupToken, ownerEmail } = req.body;
    const ipAddress = req.ip || (req.headers['x-forwarded-for'] as string) || '';
    const userAgent = req.get('user-agent') || '';

    const session = await stoqwiseDb.setupPlatformOwner({
      password: String(password || ''),
      confirmPassword: String(confirmPassword || ''),
      setupToken: setupToken ? String(setupToken) : undefined,
      ownerEmail: ownerEmail ? String(ownerEmail) : undefined,
      ipAddress,
      userAgent,
    });

    return res.json({ success: true, ...session });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to complete first-time owner setup.');
  }
});

app.post('/api/admin/auth/login', async (req: Request, res: Response) => {
  try {
    const { password } = req.body;
    if (!password) {
      return res.status(400).json({ error: 'Password is required.' });
    }
    const ipAddress = req.ip || (req.headers['x-forwarded-for'] as string) || '';
    const userAgent = req.get('user-agent') || '';

    const session = await stoqwiseDb.loginPlatformAdmin({
      password: String(password),
      ipAddress,
      userAgent,
    });
    return res.json({ success: true, ...session });
  } catch (err) {
    return handleRouteError(res, err, 'Admin sign in failed.');
  }
});

app.post('/api/admin/auth/logout', requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    await stoqwiseDb.logoutAdminSessionToken((req as any).adminToken);
    return res.json({ success: true });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to sign out admin session.');
  }
});

app.post('/api/admin/auth/change-password', requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { currentPassword, newPassword, confirmNewPassword } = req.body;
    await stoqwiseDb.changePlatformAdminPassword({
      currentPassword: String(currentPassword || ''),
      newPassword: String(newPassword || ''),
      confirmNewPassword: String(confirmNewPassword || ''),
    });
    return res.json({ success: true, message: 'Admin owner password updated successfully.' });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to update admin password.');
  }
});

app.get('/api/admin/overview', requirePlatformAdmin, async (_req: Request, res: Response) => {
  try {
    const overview = await stoqwiseDb.getAdminOverview();
    return res.json({ success: true, overview });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load admin overview.');
  }
});

app.get('/api/admin/companies', requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const search = req.query.search ? String(req.query.search) : undefined;
    const companies = await stoqwiseDb.getAdminCompanies(search);
    return res.json({ success: true, companies });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load companies.');
  }
});

app.post('/api/admin/companies/:id/suspend', requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const company = await stoqwiseDb.adminSuspendCompany(req.params.id, req.body?.reason);
    return res.json({ success: true, company });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to suspend company.');
  }
});

app.post('/api/admin/companies/:id/reactivate', requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const company = await stoqwiseDb.adminReactivateCompany(req.params.id);
    return res.json({ success: true, company });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to reactivate company.');
  }
});

app.get('/api/admin/payments', requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const status = req.query.status ? String(req.query.status) : undefined;
    const payments = await stoqwiseDb.getAdminPayments(status);
    return res.json({ success: true, payments });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load subscription payments.');
  }
});

app.post('/api/admin/payments/:id/approve', requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const result = await stoqwiseDb.adminApprovePayment(req.params.id);
    return res.json({ success: true, ...result });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to approve payment.');
  }
});

app.post('/api/admin/payments/:id/reject', requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const payment = await stoqwiseDb.adminRejectPayment(req.params.id, req.body?.reason);
    return res.json({ success: true, payment });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to reject payment.');
  }
});

app.get('/api/admin/referrers', requirePlatformAdmin, async (_req: Request, res: Response) => {
  try {
    const referrers = await stoqwiseDb.getAdminReferrers();
    return res.json({ success: true, referrers });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load referrers.');
  }
});

app.post('/api/admin/referrers/:id/approve', requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const referrer = await stoqwiseDb.adminApproveReferrer(req.params.id);
    return res.json({ success: true, referrer });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to approve referrer.');
  }
});

app.post('/api/admin/referrers/:id/reject', requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const referrer = await stoqwiseDb.adminRejectReferrer(req.params.id, req.body?.reason);
    return res.json({ success: true, referrer });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to reject referrer.');
  }
});

app.get('/api/admin/commissions', requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const data = await stoqwiseDb.getAdminCommissions({
      status: req.query.status ? String(req.query.status) : undefined,
      referrerQuery: req.query.referrer ? String(req.query.referrer) : undefined,
      companyQuery: req.query.company ? String(req.query.company) : undefined,
      dateFrom: req.query.dateFrom ? String(req.query.dateFrom) : undefined,
      dateTo: req.query.dateTo ? String(req.query.dateTo) : undefined,
    });
    return res.json({ success: true, ...data });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load referral commissions.');
  }
});

app.put('/api/admin/commissions/:id/status', requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { status, payoutDate, amountPaidNgn, paymentReference } = req.body;
    if (status !== 'paid' && status !== 'not_paid') {
      return res.status(400).json({ error: 'Commission status must be paid or not_paid.' });
    }
    const commission = await stoqwiseDb.adminUpdateCommissionStatus({
      commissionId: req.params.id,
      status,
      payoutDate,
      amountPaidNgn: amountPaidNgn !== undefined ? Number(amountPaidNgn) : undefined,
      paymentReference,
    });
    return res.json({ success: true, commission });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to update commission payout status.');
  }
});

app.put('/api/admin/settings/payment', requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { bankName, accountName, accountNumber } = req.body;
    const paymentDetails = await stoqwiseDb.adminUpdatePaymentSettings({
      paymentBankName: String(bankName || ''),
      paymentAccountName: String(accountName || ''),
      paymentAccountNumber: String(accountNumber || ''),
    });
    return res.json({ success: true, paymentDetails });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to update STOQWISE payment details.');
  }
});

app.put('/api/admin/settings/commission', requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { commissionPercentage } = req.body;
    const updated = await stoqwiseDb.adminUpdateCommissionPercentage(Number(commissionPercentage));
    return res.json({ success: true, ...updated });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to update referral commission percentage.');
  }
});

app.get('/api/admin/pricing', requirePlatformAdmin, async (_req: Request, res: Response) => {
  try {
    const pricing = await stoqwiseDb.getAdminPricing();
    return res.json({ success: true, ...pricing });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load pricing configuration.');
  }
});

app.put('/api/admin/settings/pricing', requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { monthlyPriceNgn, annualPriceNgn, businessPriceNgn, businessAnnualPriceNgn, applyMode, confirmed, notes } = req.body;
    const result = await stoqwiseDb.adminUpdatePricing({
      monthlyPriceNgn: Number(monthlyPriceNgn),
      annualPriceNgn: Number(annualPriceNgn),
      businessPriceNgn: businessPriceNgn !== undefined ? Number(businessPriceNgn) : undefined,
      businessAnnualPriceNgn: businessAnnualPriceNgn !== undefined ? Number(businessAnnualPriceNgn) : undefined,
      applyMode: applyMode === 'next_renewal' ? 'next_renewal' : 'new_only',
      confirmed: !!confirmed,
      notes: notes ? String(notes) : undefined,
      performedBy: 'Platform Owner',
    });
    return res.json({ success: true, ...result });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to update subscription pricing.');
  }
});

app.put('/api/admin/settings/trial', requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { trialDays, applyScope } = req.body;
    const result = await stoqwiseDb.adminUpdateTrialSettings({
      trialDays: Number(trialDays),
      applyScope: applyScope === 'existing_trial' ? 'existing_trial' : 'new_only',
      performedBy: 'Platform Owner',
    });
    return res.json({ success: true, ...result });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to update trial duration settings.');
  }
});

app.get('/api/admin/companies/:id', requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const detail = await stoqwiseDb.getAdminCompanyDetail(req.params.id);
    return res.json({ success: true, detail });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load company details.');
  }
});

app.post('/api/admin/companies/:id/trial', requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { action, extendDays, customExpiryDate } = req.body;
    const company = await stoqwiseDb.adminManageCompanyTrial({
      companyId: req.params.id,
      action: action === 'set_custom_expiry' ? 'set_custom_expiry' : 'extend_days',
      extendDays: extendDays !== undefined ? Number(extendDays) : undefined,
      customExpiryDate: customExpiryDate ? String(customExpiryDate) : undefined,
      performedBy: 'Platform Owner',
    });
    return res.json({ success: true, company });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to update company trial duration.');
  }
});

app.put('/api/admin/companies/:id/subscription', requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { subscriptionStatus, subscriptionPlanType, subscriptionTier, subscriptionEndsAt, extendDays } = req.body;
    const company = await stoqwiseDb.adminUpdateCompanySubscription({
      companyId: req.params.id,
      subscriptionStatus,
      subscriptionPlanType,
      subscriptionTier:
        subscriptionTier === 'business' || subscriptionTier === 'pro' ? subscriptionTier : undefined,
      subscriptionEndsAt: subscriptionEndsAt ? String(subscriptionEndsAt) : undefined,
      extendDays: extendDays !== undefined ? Number(extendDays) : undefined,
      performedBy: 'Platform Owner',
    });
    return res.json({ success: true, company });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to update company subscription status.');
  }
});

app.put('/api/admin/companies/:id/ai-scanner', requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const enabled = req.body?.enabled !== false;
    const company = await stoqwiseDb.adminSetCompanyAiScanner(req.params.id, enabled, 'Platform Owner');
    return res.json({ success: true, company });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to update AI Waybill Scanner setting.');
  }
});

app.post('/api/admin/companies/:id/payments/manual', requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { billingCycle, planTier, amountNgn, paymentReference, notes, paymentDate } = req.body;
    const result = await stoqwiseDb.adminRecordManualPayment({
      companyId: req.params.id,
      planTier: normalizeSubscriptionTier(planTier),
      billingCycle: billingCycle === 'annual' ? 'annual' : 'monthly',
      amountNgn: amountNgn !== undefined && amountNgn !== '' ? Number(amountNgn) : undefined,
      paymentReference: paymentReference ? String(paymentReference) : undefined,
      notes: notes ? String(notes) : undefined,
      paymentDate: paymentDate ? String(paymentDate) : undefined,
      performedBy: 'Platform Owner',
    });
    return res.json({ success: true, ...result });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to record manual subscription payment.');
  }
});

app.get('/api/admin/subscriptions', requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const filter = req.query.filter ? String(req.query.filter) : 'all';
    const search = req.query.search ? String(req.query.search) : '';
    const data = await stoqwiseDb.getAdminSubscriptions(filter, search);
    return res.json({ success: true, ...data });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load subscription management overview.');
  }
});

app.get('/api/admin/analytics', requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const analytics = await stoqwiseDb.getAdminAnalytics({
      range: req.query.range ? String(req.query.range) : 'this_month',
      dateFrom: req.query.dateFrom ? String(req.query.dateFrom) : undefined,
      dateTo: req.query.dateTo ? String(req.query.dateTo) : undefined,
    });
    return res.json({ success: true, analytics });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load platform analytics.');
  }
});

app.post('/api/admin/notifications', requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { title, message, targetType, targetCompanyId } = req.body;
    const notification = await stoqwiseDb.adminCreateNotification({
      title: String(title || ''),
      message: String(message || ''),
      targetType: targetType === 'company' ? 'company' : 'all',
      targetCompanyId: targetCompanyId ? String(targetCompanyId) : undefined,
      createdBy: 'Platform Owner',
    });
    return res.json({ success: true, notification });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to dispatch announcement notification.');
  }
});

app.get('/api/admin/notifications', requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 100));
    const notifications = await stoqwiseDb.adminGetNotifications(limit);
    return res.json({ success: true, notifications });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load sent announcements.');
  }
});

app.get('/api/admin/activity-logs', requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const limit = Math.min(500, Math.max(20, Number(req.query.limit) || 200));
    const logs = await stoqwiseDb.getAdminActivityLogs(limit);
    return res.json({ success: true, logs });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load admin activity logs.');
  }
});

// ==========================================
// STOQWISE AUTOMATED MESSAGE: COMPANY ROUTES
// ==========================================

function canManageAutomatedMessage(user: User): boolean {
  return user.role === 'admin' || user.role === 'manager' || !!user.permissions?.canManageSettings;
}

function isLocalHostHeader(host: string): boolean {
  const clean = host.trim().toLowerCase();
  return /^localhost(:\d+)?$/.test(clean) || /^127\.0\.0\.1(:\d+)?$/.test(clean) || /^0\.0\.0\.0(:\d+)?$/.test(clean);
}

function normalizeAllowedTargetBaseUrl(candidate?: unknown): string | null {
  if (typeof candidate !== 'string') return null;
  const trimmed = candidate.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (
      parsed.hostname === 'stoqwise.ai.studio' ||
      parsed.hostname.endsWith('.run.app')
    ) {
      return `${parsed.protocol}//${parsed.host}`;
    }
    return null;
  } catch {
    return null;
  }
}

function getRequestBaseUrl(req: Request, preferredTargetUrl?: unknown): string {
  const allowedOverride = normalizeAllowedTargetBaseUrl(preferredTargetUrl);
  if (allowedOverride) return allowedOverride;

  const forwardedHost = String(req.headers['x-forwarded-host'] || '')
    .split(',')[0]
    .trim();
  const rawHost = forwardedHost || req.get('host') || '';
  if (rawHost && !isLocalHostHeader(rawHost)) {
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const protocol = forwardedProto === 'http' || forwardedProto === 'https' ? forwardedProto : 'https';
    const effectiveProto =
      rawHost.includes('.run.app') || rawHost.includes('stoqwise.ai.studio') ? 'https' : protocol;
    return `${effectiveProto}://${rawHost}`;
  }

  const envUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (envUrl && envUrl !== 'MY_APP_URL' && !envUrl.includes('localhost') && !envUrl.includes('127.0.0.1')) {
    return envUrl;
  }

  return 'https://stoqwise.ai.studio';
}

app.get('/api/automated-message/dashboard', requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const requestedBranch = req.query.branchId ? String(req.query.branchId) : undefined;
    const effectiveBranch = !user.permissions.canAccessAllBranches && user.branchId
      ? user.branchId
      : requestedBranch;
    const data = await automateEngine.getDashboard(
      user.companyId,
      effectiveBranch,
      getRequestBaseUrl(req, req.query.targetBaseUrl)
    );
    return res.json({ success: true, ...data });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load Automated Message dashboard.');
  }
});

app.put('/api/automated-message/settings', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!canManageAutomatedMessage(user)) {
      return res.status(403).json({ error: 'Administrator or manager access required to configure Automated Message.' });
    }
    const settings = await automateEngine.updateSettings(user.companyId, user.id, user.fullName, req.body || {});
    return res.json({ success: true, settings });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to update Automated Message settings.');
  }
});

app.put('/api/automated-message/templates/:eventType', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!canManageAutomatedMessage(user)) {
      return res.status(403).json({ error: 'Administrator or manager access required to edit message templates.' });
    }
    if (req.params.eventType !== 'arrival') {
      return res.status(400).json({
        error: 'Only Branch Arrival automatic SMS templates are supported.',
      });
    }
    const result = await automateEngine.saveTemplate({
      companyId: user.companyId,
      eventType: req.params.eventType as SmsEventType,
      templateBody: String(req.body?.templateBody || ''),
      isActive: req.body?.isActive,
      userId: user.id,
      userName: user.fullName,
    });
    if (!result.success) {
      return res.status(400).json({ error: result.error || 'Invalid message template.' });
    }
    return res.json({ success: true, template: result.template });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to save message template.');
  }
});

app.put('/api/automated-message/branch-profile', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const requestedBranchId = String(req.body?.branchId || user.branchId || '').trim();
    if (!requestedBranchId) {
      return res.status(400).json({ error: 'Target branch ID is required.' });
    }
    if (!user.permissions.canAccessAllBranches && user.branchId && requestedBranchId !== user.branchId) {
      return res.status(403).json({ error: 'You can only update your assigned branch address and phone.' });
    }

    const branchList = await stoqwiseDb.getBranches(user.companyId);
    const targetBranch = branchList.find((b) => b.id === requestedBranchId);
    if (!targetBranch) {
      return res.status(404).json({ error: 'Branch not found in your company.' });
    }

    const addressProvided = req.body?.address !== undefined;
    const phoneProvided = req.body?.phone !== undefined;
    const address = String(req.body?.address ?? '').trim();
    const phone = String(req.body?.phone ?? '').trim();

    if (!addressProvided && !phoneProvided) {
      return res.status(400).json({ error: 'Branch address or contact phone number is required.' });
    }

    if (isHeadquartersBranch(targetBranch) && addressProvided) {
      return res.status(400).json({
        error: 'Headquarters Address is managed in Administration -> Company Profile.',
      });
    }

    if (addressProvided && isPlaceholderAddress(address)) {
      return res.status(400).json({
        error: 'Full Branch Address is required and cannot be blank or a generic placeholder.',
      });
    }
    if (phoneProvided && !isValidPhoneNumberInput(phone)) {
      return res.status(400).json({ error: 'A valid Branch Contact Phone number is required.' });
    }

    const updated = await stoqwiseDb.updateBranch(
      requestedBranchId,
      {
        ...(addressProvided ? { address } : {}),
        ...(phoneProvided ? { phone } : {}),
      },
      user.companyId
    );
    if (!updated) {
      return res.status(404).json({ error: 'Branch not found in your company.' });
    }

    return res.json({ success: true, branch: updated });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to update branch contact details.');
  }
});

app.post('/api/automated-message/devices', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!canManageAutomatedMessage(user)) {
      return res.status(403).json({ error: 'Administrator or manager access required to connect an Android device.' });
    }
    const deviceName = String(req.body?.deviceName || '').trim() || 'Company Android Phone';
    const branchId = req.body?.branchId ? String(req.body.branchId) : undefined;
    const result = await automateEngine.createDeviceConnection({
      companyId: user.companyId,
      branchId,
      deviceName,
      userId: user.id,
      userName: user.fullName,
      baseUrl: getRequestBaseUrl(req, req.body?.targetBaseUrl),
    });
    return res.json({ success: true, ...result });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to create Automate device connection.');
  }
});

app.post('/api/automated-message/devices/:id/disconnect', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!canManageAutomatedMessage(user)) {
      return res.status(403).json({ error: 'Administrator or manager access required to disconnect Android devices.' });
    }
    const result = await automateEngine.disconnectDevice({
      companyId: user.companyId,
      deviceId: req.params.id,
      userId: user.id,
      userName: user.fullName,
    });
    if (!result.success) {
      return res.status(404).json({ error: result.error });
    }
    return res.json({ success: true, device: result.device });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to disconnect Automate device.');
  }
});

app.get('/api/automated-message/flow-file', async (_req: Request, res: Response) => {
  try {
    const flow = await automateEngine.getFlowTemplateDownload();
    if (!flow) {
      return res.status(404).json({
        error: 'No base .flo Automate flow file has been uploaded yet. Upload your exported .flo flow inside Automated Message -> Setup.',
      });
    }
    res.setHeader('Content-Type', flow.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${flow.fileName}"`);
    res.setHeader('Content-Length', String(flow.buffer.length));
    return res.send(flow.buffer);
  } catch (err) {
    return handleRouteError(res, err, 'Failed to serve STOQWISE Automate .flo flow file.');
  }
});

app.post('/api/automated-message/flow-file', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!canManageAutomatedMessage(user)) {
      return res.status(403).json({ error: 'Administrator or manager access required to upload the base .flo flow file.' });
    }
    const fileName = String(req.body?.fileName || '').trim();
    const contentBase64 = String(req.body?.contentBase64 || '').trim();
    const mimeType = req.body?.mimeType ? String(req.body.mimeType) : undefined;
    const notes = req.body?.notes ? String(req.body.notes) : undefined;
    if (!fileName || !contentBase64) {
      return res.status(400).json({ error: 'Flow file name and base64 content are required.' });
    }
    const meta = await automateEngine.saveFlowTemplate({
      fileName,
      mimeType,
      contentBase64,
      notes,
      userId: user.id,
      userName: user.fullName,
    });
    return res.json({ success: true, flowFileMeta: meta });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to save base .flo Automate flow file.');
  }
});

app.get('/api/automated-message/workflow-blueprint', requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const company = await stoqwiseDb.getCompany(user.companyId);
    const blueprint = automateEngine.buildWorkflowBlueprint({
      companyId: user.companyId,
      companyName: company?.name,
      baseUrl: getRequestBaseUrl(req, req.query.targetBaseUrl),
    });
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', 'attachment; filename="stoqwise-automate-workflow.json"');
    return res.send(JSON.stringify(blueprint, null, 2));
  } catch (err) {
    return handleRouteError(res, err, 'Failed to generate STOQWISE Automate workflow blueprint.');
  }
});

app.post('/api/automated-message/test-sms', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!canManageAutomatedMessage(user)) {
      return res.status(403).json({ error: 'Administrator or manager access required to send a test SMS.' });
    }
    const result = await automateEngine.queueTestJob({
      companyId: user.companyId,
      branchId: req.body?.branchId ? String(req.body.branchId) : user.branchId,
      recipientPhone: String(req.body?.recipientPhone || ''),
      recipientName: req.body?.recipientName ? String(req.body.recipientName) : undefined,
      eventType: req.body?.eventType as SmsEventType,
      userId: user.id,
      userName: user.fullName,
    });
    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }
    return res.json({ success: true, job: result.job });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to queue Automate test SMS.');
  }
});

app.get('/api/automated-message/jobs', requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const requestedBranch = req.query.branchId ? String(req.query.branchId) : undefined;
    const effectiveBranch = !user.permissions.canAccessAllBranches && user.branchId
      ? user.branchId
      : requestedBranch;
    const data = await automateEngine.listJobs({
      companyId: user.companyId,
      status: req.query.status ? String(req.query.status) : undefined,
      eventType: req.query.eventType ? String(req.query.eventType) : undefined,
      branchId: effectiveBranch,
      search: req.query.search ? String(req.query.search) : undefined,
      page: req.query.page ? Number(req.query.page) : 1,
      pageSize: req.query.pageSize ? Number(req.query.pageSize) : 20,
    });
    return res.json({ success: true, ...data });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load Automated Message jobs.');
  }
});

app.get('/api/automated-message/jobs/:id/attempts', requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const attempts = await automateEngine.getJobAttempts(user.companyId, req.params.id);
    return res.json({ success: true, attempts });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load SMS job attempts.');
  }
});

app.post('/api/automated-message/jobs/retry', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!canManageAutomatedMessage(user) && !user.permissions.canEdit) {
      return res.status(403).json({ error: 'Permission denied to retry failed SMS jobs.' });
    }
    const jobIds = Array.isArray(req.body?.jobIds) ? req.body.jobIds.map(String) : undefined;
    const result = await automateEngine.retryFailedJobs({
      companyId: user.companyId,
      jobIds,
      userId: user.id,
      userName: user.fullName,
    });
    return res.json({ success: true, ...result });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to retry failed SMS jobs.');
  }
});

// ==========================================
// LLAMALAB AUTOMATE DEVICE API ENDPOINTS
// ==========================================

async function requireAutomateDevice(req: Request, res: Response, next: NextFunction) {
  const authHeader = String(req.headers.authorization || '');
  const headerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const fallbackToken = String(req.headers['x-device-token'] || '').trim();
  const token = headerToken || fallbackToken;

  const authResult = await automateEngine.authenticateDeviceToken(token);
  if (!authResult.device) {
    return res.status(authResult.statusCode || 401).json({
      success: false,
      error: authResult.error || 'Unauthorized Automate device.',
    });
  }
  (req as any).automateDevice = authResult.device;
  next();
}

app.post('/api/automate/device/authenticate', requireAutomateDevice, async (req: Request, res: Response) => {
  try {
    const device = (req as any).automateDevice;
    const result = await automateEngine.authenticateDeviceFromAndroid(device, req.body || {});
    return res.json({
      success: true,
      authenticated: true,
      ...result,
    });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to authenticate Android Automate device.');
  }
});

app.get('/api/automate/device/status', requireAutomateDevice, async (req: Request, res: Response) => {
  try {
    const device = (req as any).automateDevice;
    const result = await automateEngine.authenticateDeviceFromAndroid(device, {});
    return res.json({ success: true, authenticated: true, ...result });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to fetch Automate device status.');
  }
});

app.get(['/api/automate/jobs/next', '/api/automate/jobs/poll'], requireAutomateDevice, async (req: Request, res: Response) => {
  try {
    const device = (req as any).automateDevice;
    const poll = await automateEngine.pollNextJobForDevice(device);
    return res.json({ success: true, ...poll });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to retrieve next SMS job for Automate.');
  }
});

app.post(['/api/automate/jobs/report', '/api/automate/jobs/:id/report'], requireAutomateDevice, async (req: Request, res: Response) => {
  try {
    const device = (req as any).automateDevice;
    const jobId = String(req.params.id || req.body?.jobId || '').trim();
    if (!jobId) {
      return res.status(400).json({ success: false, error: 'SMS jobId is required.' });
    }
    const result = await automateEngine.reportJobResult({
      device,
      jobId,
      leaseToken: req.body?.leaseToken ? String(req.body.leaseToken) : undefined,
      status: String(req.body?.status || req.body?.outcome || ''),
      deliveryConfirmed: Boolean(req.body?.deliveryConfirmed),
      failureReason: req.body?.failureReason ? String(req.body.failureReason) : req.body?.errorMessage ? String(req.body.errorMessage) : undefined,
      failureCode: req.body?.failureCode ? String(req.body.failureCode) : req.body?.errorCode ? String(req.body.errorCode) : undefined,
      carrierReport: req.body?.carrierReport ? String(req.body.carrierReport) : undefined,
      permanentFailure: Boolean(req.body?.permanentFailure),
    });
    if (!result.success) {
      return res.status(result.statusCode || 400).json({ success: false, error: result.error });
    }
    return res.json({
      success: true,
      duplicateIgnored: Boolean(result.duplicateIgnored),
      job: result.job,
    });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to record Automate SMS job result.');
  }
});

// ==========================================
// FREE ANDROID SMS GATEWAY (api.sms-gate.app)
// ==========================================

// ==========================================
// DIRECT ANDROID APK RELEASE DOWNLOAD (GITHUB RELEASES API)
// ==========================================

app.get('/api/app-release/latest', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const forceRefresh = req.query.refresh === '1' || req.query.force === '1';
  const resolved = await resolveLatestMainStoqwiseApkRelease(forceRefresh);
  if (!resolved.ok) {
    return res.status(resolved.status).json({
      ok: false,
      code: resolved.code,
      error: resolved.message,
    });
  }
  return res.json({
    ok: true,
    releaseTag: resolved.releaseTag,
    releaseName: resolved.releaseName,
    publishedAt: resolved.publishedAt,
    fileName: resolved.downloadFileName,
    sizeBytes: resolved.sizeBytes,
    downloadUrl: `/api/app-release/download?tag=${encodeURIComponent(resolved.releaseTag)}`,
  });
});

const handleDirectMainApkDownload = async (_req: Request, res: Response) => {
  const resolved = await resolveLatestMainStoqwiseApkRelease(false);
  if (!resolved.ok) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(resolved.status).json({
      ok: false,
      code: resolved.code,
      error: resolved.message,
    });
  }

  const streamed = await streamGithubAssetById(
    resolved.assetId,
    resolved.downloadFileName,
    resolved.sizeBytes,
    res
  );
  if (!streamed.ok && !res.headersSent) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(streamed.status || 502).json({
      ok: false,
      error: streamed.message || 'Unable to download the STOQWISE APK right now.',
    });
  }
};

app.get(
  ['/api/app-release/download', '/Stoqwise.apk', '/stoqwise.apk', '/downloads'],
  handleDirectMainApkDownload
);

const handleDirectSmsGatewayApkDownload = async (_req: Request, res: Response) => {
  try {
    const apkPath = getLocalSmsGatewayApkPath();
    const apkInfo = await getDirectSmsGatewayApkInfo();

    if (!apkPath || !apkInfo.available) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(404).json({
        error: 'The STOQWISE-hosted Capcom6 Android SMS Gateway APK is temporarily unavailable.',
      });
    }

    const stat = fs.statSync(apkPath);
    const safeDownloadName = (apkInfo.fileName || 'capcom6-sms-gateway.apk').replace(/[^A-Za-z0-9._-]/g, '_');

    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', `attachment; filename="${safeDownloadName}"`);
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Apk-Source', 'capcom6_stoqwise_hosted');
    res.setHeader('X-App-Package', apkInfo.packageId);
    res.setHeader('X-App-Version', apkInfo.versionName);
    if (apkInfo.sha256) {
      res.setHeader('X-Apk-Sha256', apkInfo.sha256);
    }
    res.setHeader('Cache-Control', 'no-store');
    return fs.createReadStream(apkPath).pipe(res);
  } catch (err) {
    if (!res.headersSent) {
      return handleRouteError(res, err, 'Unable to download the Capcom6 Android SMS Gateway APK right now.');
    }
  }
};

app.get('/api/sms-gateway/apk-info', async (_req: Request, res: Response) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const apkInfo = await getDirectSmsGatewayApkInfo();
    return res.json({ success: true, apkInfo });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load Android SMS Gateway package details.');
  }
});

app.get('/api/sms-gateway/license', (_req: Request, res: Response) => {
  const licenseText = getCapcom6LicenseText();
  if (!licenseText) {
    return res.status(404).type('text/plain').send('Apache-2.0 license notice file not found.');
  }
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  return res.send(licenseText);
});

app.post('/api/admin/sms-gateway/check-update', requirePlatformAdmin, async (_req: Request, res: Response) => {
  try {
    const result = await checkAndSyncCapcom6Update();
    const apkInfo = await getDirectSmsGatewayApkInfo();
    return res.json({ success: true, ...result, apkInfo });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to check for Capcom6 SMS Gateway updates.');
  }
});

app.get(
  ['/api/sms-gateway/download-apk', '/Stoqwise-SMS.apk'],
  handleDirectSmsGatewayApkDownload
);

app.get('/api/sms-gateway/dashboard', requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const data = await smsGateAppEngine.getDashboard(user.companyId);
    return res.json({ success: true, ...data });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load Android SMS Gateway dashboard.');
  }
});

app.post('/api/sms-gateway/connect', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!canManageAutomatedMessage(user)) {
      return res.status(403).json({
        error: 'Administrator or manager access required to connect Android SMS Gateway.',
      });
    }
    const result = await smsGateAppEngine.connectCompanyGateway({
      companyId: user.companyId,
      username: String(req.body?.username || ''),
      password: req.body?.password !== undefined ? String(req.body.password) : undefined,
      ownerTestPhone: req.body?.ownerTestPhone ? String(req.body.ownerTestPhone) : undefined,
      baseUrl: getRequestBaseUrl(req, req.body?.targetBaseUrl),
      userId: user.id,
      userName: user.fullName,
    });
    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }
    return res.json(result);
  } catch (err) {
    return handleRouteError(res, err, 'Failed to connect Android SMS Gateway.');
  }
});

app.put('/api/sms-gateway/toggle', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!canManageAutomatedMessage(user)) {
      return res.status(403).json({
        error: 'Administrator or manager access required to toggle Auto-SMS.',
      });
    }
    const result = await smsGateAppEngine.setMasterKillSwitch({
      companyId: user.companyId,
      enabled: Boolean(req.body?.enabled),
      userId: user.id,
      userName: user.fullName,
    });
    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }
    return res.json(result);
  } catch (err) {
    return handleRouteError(res, err, 'Failed to update Auto-SMS master switch.');
  }
});

app.post('/api/sms-gateway/disconnect', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!canManageAutomatedMessage(user)) {
      return res.status(403).json({
        error: 'Administrator or manager access required to disconnect Android SMS Gateway.',
      });
    }
    const result = await smsGateAppEngine.disconnectGateway({
      companyId: user.companyId,
      userId: user.id,
      userName: user.fullName,
    });
    return res.json(result);
  } catch (err) {
    return handleRouteError(res, err, 'Failed to disconnect Android SMS Gateway.');
  }
});

app.post('/api/sms-gateway/test-sms', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!canManageAutomatedMessage(user)) {
      return res.status(403).json({
        error: 'Administrator or manager access required to send a test SMS.',
      });
    }
    const result = await smsGateAppEngine.sendTestSms({
      companyId: user.companyId,
      recipientPhone: String(req.body?.recipientPhone || ''),
      userId: user.id,
      userName: user.fullName,
    });
    if (!result.success) {
      return res.status(400).json({ error: result.error, log: result.log });
    }
    return res.json(result);
  } catch (err) {
    return handleRouteError(res, err, 'Failed to send test SMS.');
  }
});

app.put('/api/sms-gateway/templates/arrival', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!canManageAutomatedMessage(user)) {
      return res.status(403).json({
        error: 'Administrator or manager access required to edit message templates.',
      });
    }
    const result = await smsGateAppEngine.saveArrivalTemplate({
      companyId: user.companyId,
      templateBody: String(req.body?.templateBody || ''),
      isActive: req.body?.isActive,
      userId: user.id,
      userName: user.fullName,
    });
    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }
    return res.json({ success: true, template: result.template });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to save arrival SMS template.');
  }
});

app.get('/api/sms-gateway/logs', requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const logs = await smsGateAppEngine.listLogs({
      companyId: user.companyId,
      status: req.query.status ? String(req.query.status) : undefined,
      search: req.query.search ? String(req.query.search) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : 50,
    });
    return res.json({ success: true, logs });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load SMS delivery logs.');
  }
});

app.post('/api/sms-gateway/logs/:id/retry', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!canManageAutomatedMessage(user) && !user.permissions.canEdit) {
      return res.status(403).json({ error: 'Permission denied to retry failed SMS.' });
    }
    const result = await smsGateAppEngine.retryLog({
      companyId: user.companyId,
      logId: req.params.id,
      userId: user.id,
      userName: user.fullName,
    });
    if (!result.success) {
      return res.status(400).json({ error: result.error, log: result.log });
    }
    return res.json(result);
  } catch (err) {
    return handleRouteError(res, err, 'Failed to retry SMS.');
  }
});

app.post('/api/sms-gateway/logs/:id/sync-status', requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const result = await smsGateAppEngine.syncLogStatusFromCloud({
      companyId: user.companyId,
      logId: req.params.id,
    });
    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }
    return res.json(result);
  } catch (err) {
    return handleRouteError(res, err, 'Failed to check SMS status.');
  }
});

app.post('/api/sms-gateway/webhook/:companyId', async (req: Request, res: Response) => {
  try {
    const token = String(
      req.query.token || req.headers['x-webhook-token'] || ''
    ).trim();
    const result = await smsGateAppEngine.handleIncomingWebhook({
      companyId: req.params.companyId,
      token,
      body: req.body,
    });
    return res.status(result.statusCode).json(result);
  } catch (err) {
    return handleRouteError(res, err, 'Failed to process SMS Gateway webhook.');
  }
});

// ==========================================
// SUPER ADMIN SMS CENTRE MONITOR ROUTES
// ==========================================

app.get('/api/admin/sms-centre/overview', requirePlatformAdmin, async (_req: Request, res: Response) => {
  try {
    const data = await smsGateAppEngine.getAdminOverview();
    return res.json({ success: true, ...data });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load Automated Message platform monitor.');
  }
});

app.post('/api/admin/sms-centre/gateways/:id/suspend', requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const suspend = req.body?.suspend !== false;
    const result = await smsEngine.adminSetGatewaySuspension({
      gatewayId: req.params.id,
      suspend,
      reason: req.body?.reason ? String(req.body.reason) : undefined,
    });
    if (!result.success) {
      return res.status(404).json({ error: result.error });
    }
    return res.json({ success: true, gateway: result.gateway });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to update gateway suspension status.');
  }
});

app.put('/api/admin/sms-centre/sender-applications/:id', requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const result = await smsEngine.adminUpdateSenderApplicationStatus({
      applicationId: req.params.id,
      status: String(req.body?.status || '') as SmsSenderApprovalStatus,
      rejectionReason: req.body?.rejectionReason ? String(req.body.rejectionReason) : undefined,
      adminNotes: req.body?.adminNotes !== undefined ? String(req.body.adminNotes) : undefined,
    });
    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }
    return res.json({ success: true, application: result.application });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to update sender identity application.');
  }
});

// ==========================================
// STOQWISE SMS GATEWAY PLATFORM & PUBLIC REST API
// ==========================================
registerGatewayRoutes(app, { requirePlatformAdmin, getRequestBaseUrl });

// ==========================================
// STOQWISE AI ASSISTANT (MODULAR PROVIDER)
// ==========================================
registerAiAssistantRoutes(app, { requireAuth: requireScanAuth, requireNotSuspended });

// ==========================================
// VITE DEV SERVER / PRODUCTION STATIC SERVE
// ==========================================

// Return JSON 404 for unknown API paths rather than SPA HTML
app.all('/api/*', (_req: Request, res: Response) => {
  return res.status(404).json({ error: 'API endpoint not found.' });
});

async function startServer() {
  app.use(['/admin', '/dashboard', '/auth'], (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    next();
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      plugins: [
        {
          name: 'stoqwise-disable-hmr-ws',
          transform(code, id) {
            if (id.replace(/\\/g, '/').endsWith('/vite/dist/client/client.mjs')) {
              return {
                code: code.replace(
                  /let wsTransport = createWebSocketModuleRunnerTransport\(\{[\s\S]*?\}\);/,
                  'let wsTransport = { async connect() {}, async disconnect() {}, send() {} };'
                ),
                map: null,
              };
            }
          },
        },
      ],
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    const indexHtmlPath = path.resolve(distPath, 'index.html');
    if (fs.existsSync(distPath) && fs.existsSync(indexHtmlPath)) {
      app.use(
        express.static(distPath, {
          index: false,
          setHeaders: (res, filePath) => {
            const normalized = filePath.replace(/\\/g, '/');
            if (
              normalized.endsWith('/index.html') ||
              normalized.endsWith('/sw.js') ||
              normalized.endsWith('/registerSW.js') ||
              normalized.endsWith('/manifest.webmanifest') ||
              normalized.endsWith('/version.json')
            ) {
              res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
            } else if (/\/assets\/.+-[A-Za-z0-9_-]{6,}\.(js|css|woff2?|png|jpe?g|svg|webp)$/i.test(normalized)) {
              res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            } else if (normalized.endsWith('/robots.txt') || normalized.endsWith('/sitemap.xml') || normalized.endsWith('/llms.txt')) {
              res.setHeader('Cache-Control', 'public, max-age=300, must-revalidate');
            } else {
              res.setHeader('Cache-Control', 'public, max-age=3600, must-revalidate');
            }
          },
        })
      );

      const sendSpaIndex = (req: Request, res: Response) => {
        if (req.path.startsWith('/api/')) {
          return res.status(404).json({ error: 'API endpoint not found.' });
        }
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.sendFile(indexHtmlPath);
      };

      app.get(['/admin', '/admin/*', '/gateway', '/gateway/*'], sendSpaIndex);
      app.get('*', sendSpaIndex);
    } else {
      console.error('Production dist/index.html missing. Run `npm run build` before starting in production.');
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`STOQWISE Server listening on port ${PORT}`);
    prewarmScanCore();
  });

  // Background sweep for Automate leases, SMS queues, expired Gateway leases, and pending webhook retries (every 60s)
  const interval = setInterval(() => {
    automateEngine.recoverExpiredJobLeases().catch((err: unknown) => {
      console.error('[STOQWISE Automate Lease Recovery] Error:', err);
    });
    smsEngine.processAllActiveGatewayQueues().catch((err) => {
      console.error('[STOQWISE SMS Worker] Sweep error:', err);
    });
    gatewayEngine.recoverExpiredLeases().catch((err) => {
      console.error('[STOQWISE Gateway Lease Recovery] Error:', err);
    });
    gatewayEngine.processPendingWebhookDeliveries().catch((err) => {
      console.error('[STOQWISE Gateway Webhook Retry] Error:', err);
    });
  }, 60_000);
  if (typeof interval.unref === 'function') interval.unref();
}

startServer().catch((err) => {
  console.error('Failed to start STOQWISE server:', err);
});
