import 'dotenv/config';
import express, { Request, Response, NextFunction } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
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
import { gatewayEngine } from './server/gatewayEngine.ts';
import { registerGatewayRoutes } from './server/gatewayRoutes.ts';
import { resolveNigerianDestination } from './server/nigeriaGeography.ts';
import { rankConsignmentMatches, ExtractedWaybillQuery } from './server/waybillMatcher.ts';
import { User, UserRole, UserPermissions, Branch, CompanySubscriptionInfo, SmsEventType, SmsSenderApprovalStatus, CURRENT_POLICY_VERSIONS } from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isProduction = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT) || 3000;

const app = express();

// Increase JSON body limit for gallery photos and payment screenshots (base64)
// Preserve exact rawBody buffer for HMAC-SHA256 webhook signature verification
app.use(
  express.json({
    limit: '30mb',
    verify: (req: any, _res, buf) => {
      req.rawBody = buf;
    },
  })
);
app.use(express.urlencoded({ extended: true, limit: '30mb' }));

function handleRouteError(res: Response, err: unknown, fallbackMessage: string) {
  if (err instanceof ValidationError) {
    return res.status(err.statusCode).json({ error: err.message });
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

app.get('/robots.txt', (req: Request, res: Response) => {
  const host = req.get('host') || 'stoqwise.ai.studio';
  const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'https';
  const sitemapUrl = host.includes('localhost') ? `${protocol}://${host}/sitemap.xml` : 'https://stoqwise.ai.studio/sitemap.xml';
  const robots = `# STOQWISE Logistics & Transport Network Robots Configuration
User-agent: *
Allow: /
Allow: /register
Allow: /portal
Allow: /gateway
Allow: /gateway/docs
Allow: /gateway/download
Allow: /terms
Allow: /privacy
Allow: /sitemap.xml
Disallow: /api/
Disallow: /dashboard
Disallow: /admin
Disallow: /auth

Sitemap: ${sitemapUrl}
`;
  res.type('text/plain');
  res.send(robots);
});

app.get('/sitemap.xml', (req: Request, res: Response) => {
  const host = req.get('host') || 'stoqwise.ai.studio';
  const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'https';
  const baseUrl = host.includes('localhost') ? `${protocol}://${host}` : 'https://stoqwise.ai.studio';
  const today = '2026-12-10';

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${baseUrl}/</loc>
    <lastmod>${today}</lastmod>
    <changefreq>daily</changefreq>
    <priority>1.0</priority>
  </url>
  <url>
    <loc>${baseUrl}/portal</loc>
    <lastmod>${today}</lastmod>
    <changefreq>daily</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>${baseUrl}/gateway</loc>
    <lastmod>${today}</lastmod>
    <changefreq>daily</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>${baseUrl}/gateway/docs</loc>
    <lastmod>${today}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>
  <url>
    <loc>${baseUrl}/gateway/download</loc>
    <lastmod>${today}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>
  <url>
    <loc>${baseUrl}/terms</loc>
    <lastmod>${today}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.8</priority>
  </url>
  <url>
    <loc>${baseUrl}/privacy</loc>
    <lastmod>${today}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.8</priority>
  </url>
</urlset>`;
  res.type('application/xml');
  res.send(xml);
});

// Auth Middleware: Extracts x-user-id / x-company-id headers and verifies against Cloud SQL
async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const userId = req.headers['x-user-id'] as string;
  const companyId = req.headers['x-company-id'] as string;

  if (!userId || !companyId) {
    return res.status(401).json({ error: 'Authentication required. Please log in.' });
  }

  try {
    const user = await stoqwiseDb.getUserById(userId);
    if (!user || user.companyId !== companyId || user.status === 'inactive') {
      return res.status(401).json({ error: 'Invalid or inactive session. Please log in again.' });
    }

    const subscription = await stoqwiseDb.getCompanySubscriptionInfo(companyId);
    (req as any).user = user;
    (req as any).companyId = companyId;
    (req as any).subscription = subscription;
    next();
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
    const monthlyPrice = Number(sub.renewalMonthlyPriceNgn ?? sub.proPriceNgn ?? 5000).toLocaleString();
    const annualPrice = Number(sub.renewalAnnualPriceNgn ?? sub.annualPriceNgn ?? 50000).toLocaleString();
    return res.status(402).json({
      error: `Your ${sub.trialDays}-day free trial or STOQWISE Pro subscription has expired. Existing records remain preserved for viewing and parcel collection. Subscribe to STOQWISE Pro (₦${monthlyPrice}/month or ₦${annualPrice}/year) to unlock full service.`,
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
    const [policyStatus, subscription] = await Promise.all([
      stoqwiseDb.checkUserPolicyAcceptance(user.id),
      stoqwiseDb.getCompanySubscriptionInfo(company.id),
    ]);

    const { passwordHash, salt, ...safeUser } = user;
    return res.json({
      success: true,
      user: safeUser,
      company,
      subscription,
      policyStatus,
    });
  } catch (err) {
    return handleRouteError(res, err, 'Server error during login.');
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

    const { name, code, address, state, phone } = req.body;
    if (!name || !code) return res.status(400).json({ error: 'Branch name and branch code are required.' });

    const branch = await stoqwiseDb.createBranch({
      id: `br_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      companyId: user.companyId,
      name: name.trim(),
      code: code.trim().toUpperCase(),
      address: address || '',
      state: state || 'Lagos',
      phone: phone || '',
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

    const { name, code, address, state, phone, status } = req.body;
    const updates: Partial<Branch> = {};
    if (name !== undefined) updates.name = name.trim();
    if (code !== undefined) updates.code = code.trim().toUpperCase();
    if (address !== undefined) updates.address = address.trim();
    if (state !== undefined) updates.state = state.trim();
    if (phone !== undefined) updates.phone = phone.trim();
    if (status !== undefined) updates.status = status;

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

    const result = await stoqwiseDb.createConsignment({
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
      customCode,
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
    });

    if (!result.success) {
      return res.status(400).json({ error: result.error });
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
    const dateParam = req.query.date ? String(req.query.date) : undefined;
    const requestedBranch = req.query.branchId ? String(req.query.branchId) : 'all';
    const effectiveBranch = !user.permissions.canAccessAllBranches && user.branchId ? user.branchId : requestedBranch;

    const [stats, accounting, allConsignments] = await Promise.all([
      stoqwiseDb.getOperationalStatistics(user.companyId, effectiveBranch === 'all' ? undefined : effectiveBranch),
      stoqwiseDb.getSimpleDailyAccounting(user.companyId, { date: dateParam, branchId: effectiveBranch }),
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
      date: accounting.date,
      stats,
      accounting,
      discrepanciesNote,
      consignments: allConsignments.slice(0, 50),
    });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to generate daily summary.');
  }
});

// ==========================================
// AI WAYBILL SCANNER (GEMINI VISION & LENS OCR MATCHING)
// ==========================================

const geminiClientCache = new Map<string, GoogleGenAI>();

function createGeminiClient(apiKey: string): GoogleGenAI {
  const existing = geminiClientCache.get(apiKey);
  if (existing) return existing;
  const client = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  if (geminiClientCache.size >= 8) {
    const firstKey = geminiClientCache.keys().next().value;
    if (firstKey) geminiClientCache.delete(firstKey);
  }
  geminiClientCache.set(apiKey, client);
  return client;
}

const LENS_COMPANY_META_TTL_MS = 10_000;
const lensCompanyMetaCache = new Map<
  string,
  { company: NonNullable<Awaited<ReturnType<typeof stoqwiseDb.getCompany>>>; branches: Branch[]; expiresAt: number }
>();

async function getCompanyMetaForLens(companyId: string) {
  const now = Date.now();
  const cached = lensCompanyMetaCache.get(companyId);
  if (cached && cached.expiresAt > now) {
    return { company: cached.company, branches: cached.branches, fromCache: true };
  }
  const [company, branches] = await Promise.all([
    stoqwiseDb.getCompany(companyId),
    stoqwiseDb.getBranches(companyId),
  ]);
  if (company) {
    if (lensCompanyMetaCache.size >= 250) {
      const oldest = lensCompanyMetaCache.keys().next().value;
      if (oldest) lensCompanyMetaCache.delete(oldest);
    }
    lensCompanyMetaCache.set(companyId, {
      company,
      branches,
      expiresAt: now + LENS_COMPANY_META_TTL_MS,
    });
  }
  return { company, branches, fromCache: false };
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function extractImageInlinePart(rawInput: string, fallbackMime = 'image/jpeg'): { mimeType: string; data: string } | null {
  const raw = String(rawInput || '').trim();
  if (!raw) return null;
  let mimeType = String(fallbackMime || 'image/jpeg').trim();
  let base64Data = raw;
  const dataUrlMatch = raw.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (dataUrlMatch) {
    mimeType = dataUrlMatch[1];
    base64Data = dataUrlMatch[2];
  }
  if (!['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'].includes(mimeType)) {
    return null;
  }
  return { mimeType, data: base64Data };
}

function classifyGeminiError(err: unknown, fallbackMessage: string): { status: number; error: string; retryable: boolean } {
  const msg = err instanceof Error ? err.message : String(err || '');
  if (/API_KEY_INVALID|PERMISSION_DENIED|403|401/i.test(msg)) {
    return {
      status: 502,
      error: 'AI scanner authentication failed. Please verify GEMINI_API_KEY in Settings > Secrets.',
      retryable: false,
    };
  }
  if (/RESOURCE_EXHAUSTED|429/i.test(msg)) {
    return {
      status: 429,
      error: 'AI waybill recognition is temporarily busy due to rate limits. Please retry in a moment or edit fields manually.',
      retryable: false,
    };
  }
  if (/timed out|timeout/i.test(msg)) {
    return {
      status: 504,
      error: 'AI recognition took longer than expected. Please retry or edit fields manually.',
      retryable: true,
    };
  }
  return {
    status: 500,
    error: msg || fallbackMessage,
    retryable: true,
  };
}

function mapGeminiErrorResponse(res: Response, err: unknown, fallbackMessage: string) {
  const info = classifyGeminiError(err, fallbackMessage);
  if (info.status === 502 || info.status === 429 || info.status === 504) {
    return res.status(info.status).json({ error: info.error });
  }
  return handleRouteError(res, err, fallbackMessage);
}

app.post('/api/ai/scan-waybill', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const company = await stoqwiseDb.getCompany(user.companyId);
    if (!company) {
      return res.status(404).json({ error: 'Company account not found.' });
    }
    if (company.aiScannerEnabled === false) {
      return res.status(403).json({
        error: 'AI Waybill Scanner is currently disabled for your company. Contact STOQWISE support to enable it.',
      });
    }

    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      return res.status(503).json({
        error: 'AI Waybill Scanner is not configured on this server (missing GEMINI_API_KEY). Please enter waybill details manually.',
      });
    }

    const rawImage = String(req.body?.imageDataUrl || req.body?.imageBase64 || '').trim();
    if (!rawImage) {
      return res.status(400).json({ error: 'Waybill photograph is required for scanning.' });
    }

    const imagePart = extractImageInlinePart(rawImage, req.body?.mimeType);
    if (!imagePart) {
      return res.status(400).json({ error: 'Unsupported image format. Please use JPEG, PNG, or WEBP.' });
    }

    const ai = createGeminiClient(apiKey);
    const prompt = `Transcribe ONLY explicitly written, readable Nigerian parcel waybill fields.
Rules:
1. Never invent missing/unreadable fields. Use "" for unreadable text and null for unreadable parcelCount.
2. Put blurry/ambiguous field keys in "uncertainFields" and brief reason in "warnings".`;

    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        senderName: { type: Type.STRING, nullable: true },
        senderPhone: { type: Type.STRING, nullable: true },
        receiverName: { type: Type.STRING, nullable: true },
        receiverPhone: { type: Type.STRING, nullable: true },
        fromCity: { type: Type.STRING, nullable: true },
        toCity: { type: Type.STRING, nullable: true },
        parcelCount: { type: Type.INTEGER, nullable: true },
        description: { type: Type.STRING, nullable: true },
        uncertainFields: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
        },
        warnings: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
        },
      },
      required: ['uncertainFields', 'warnings'],
    };

    const callScanModel = (model: string, thinkingLevel: ThinkingLevel) =>
      withTimeout(
        ai.models.generateContent({
          model,
          contents: {
            parts: [{ inlineData: imagePart }, { text: prompt }],
          },
          config: {
            thinkingConfig: { thinkingLevel },
            responseMimeType: 'application/json',
            responseSchema,
          },
        }),
        12000,
        'Waybill scan timed out.'
      );

    let parsed: any = null;
    try {
      const response = await callScanModel('gemini-3.5-flash-lite', ThinkingLevel.MINIMAL);
      parsed = JSON.parse((response.text || '{}').trim());
    } catch (primaryErr) {
      const info = classifyGeminiError(primaryErr, 'Primary scan failed');
      if (!info.retryable) {
        throw primaryErr;
      }
      const fallbackRes = await callScanModel('gemini-4-hydrogen', ThinkingLevel.LOW);
      try {
        parsed = JSON.parse((fallbackRes.text || '{}').trim());
      } catch {
        return res.status(502).json({
          error: 'Could not read structured waybill text from that photograph. Please try a clearer photo or enter fields manually.',
        });
      }
    }

    const cleanStr = (val: unknown) => (typeof val === 'string' ? val.trim() : '');
    const extracted = {
      senderName: cleanStr(parsed.senderName),
      senderPhone: cleanStr(parsed.senderPhone),
      receiverName: cleanStr(parsed.receiverName),
      receiverPhone: cleanStr(parsed.receiverPhone),
      fromCity: cleanStr(parsed.fromCity),
      toCity: cleanStr(parsed.toCity),
      parcelCount:
        typeof parsed.parcelCount === 'number' && Number.isFinite(parsed.parcelCount) && parsed.parcelCount >= 1
          ? Math.floor(parsed.parcelCount)
          : null,
      description: cleanStr(parsed.description),
    };

    const allowedKeys = new Set([
      'senderName',
      'senderPhone',
      'receiverName',
      'receiverPhone',
      'fromCity',
      'toCity',
      'parcelCount',
      'description',
    ]);
    const uncertainFields = Array.isArray(parsed.uncertainFields)
      ? Array.from(new Set(parsed.uncertainFields.map((v: unknown) => String(v)).filter((k: string) => allowedKeys.has(k))))
      : [];
    const warnings = Array.isArray(parsed.warnings)
      ? parsed.warnings.map((w: unknown) => String(w || '').trim()).filter(Boolean)
      : [];

    void stoqwiseDb
      .createAuditLog({
        companyId: user.companyId,
        userId: user.id,
        userName: user.fullName,
        action: 'AI_WAYBILL_SCANNED',
        entityType: 'CONSIGNMENT',
        entityId: user.companyId,
        details: `Scanned waybill image (${uncertainFields.length} uncertain field(s))`,
      })
      .catch(() => {});

    return res.json({
      success: true,
      extracted,
      uncertainFields,
      warnings,
    });
  } catch (err) {
    return mapGeminiErrorResponse(res, err, 'Failed to scan waybill photograph.');
  }
});

class LensHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

type LensStreamEvent =
  | {
      type: 'extracted';
      analysisMode: 'vision' | 'ocr_text';
      extracted: ExtractedWaybillQuery & { otherDetails: string };
      uncertainFields: string[];
      warnings: string[];
      timings: { companyMs: number; aiMs: number };
    }
  | {
      type: 'matches';
      matchResult: ReturnType<typeof rankConsignmentMatches>;
      timings: {
        companyMs: number;
        aiMs: number;
        dbFetchMs: number;
        matchMs: number;
        totalMs: number;
      };
    };

const LENS_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    customerName: { type: Type.STRING, nullable: true },
    senderName: { type: Type.STRING, nullable: true },
    destinationTown: { type: Type.STRING, nullable: true },
    destinationState: { type: Type.STRING, nullable: true },
    parcelDescription: { type: Type.STRING, nullable: true },
    phoneNumber: { type: Type.STRING, nullable: true },
    quantity: { type: Type.INTEGER, nullable: true },
    waybillRefText: { type: Type.STRING, nullable: true },
    otherDetails: { type: Type.STRING, nullable: true },
    transcribedText: { type: Type.STRING, nullable: true },
    uncertainFields: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    warnings: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
  },
  required: ['uncertainFields', 'warnings'],
};

async function runLensPipeline(
  user: User,
  body: any,
  onEvent?: (event: LensStreamEvent) => void
) {
  const totalStart = Date.now();

  const ocrText = String(body?.ocrText || '').trim().slice(0, 6000);
  const rawImage = String(body?.imageDataUrl || body?.imageBase64 || '').trim();
  const imagePart = rawImage ? extractImageInlinePart(rawImage, body?.mimeType) : null;

  if (!ocrText && !imagePart) {
    throw new LensHttpError(400, 'Either extracted waybill text or a captured waybill photograph is required.');
  }
  if (rawImage && !imagePart) {
    throw new LensHttpError(400, 'Unsupported image format. Please use JPEG, PNG, or WEBP.');
  }

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new LensHttpError(
      503,
      'AI waybill recognition is not configured on this server (missing GEMINI_API_KEY). You can still search parcels manually below.'
    );
  }

  const companyStart = Date.now();
  const { company, branches: companyBranches } = await getCompanyMetaForLens(user.companyId);
  const companyMs = Date.now() - companyStart;

  if (!company) {
    throw new LensHttpError(404, 'Company account not found.');
  }
  if (company.aiScannerEnabled === false) {
    throw new LensHttpError(
      403,
      'AI Waybill Scanner is currently disabled for your company. Contact STOQWISE support to enable it.'
    );
  }

  // Enforce company & branch authorization strictly, and fetch lightweight matching columns IN PARALLEL with Gemini AI
  const effectiveBranch =
    !user.permissions.canAccessAllBranches && user.branchId ? user.branchId : undefined;

  const dbFetchStart = Date.now();
  const consignmentsPromise = stoqwiseDb
    .getConsignmentsForMatching(user.companyId, { branchId: effectiveBranch, limit: 1200 })
    .then((rows) => ({ rows, dbFetchMs: Date.now() - dbFetchStart }));

  const ai = createGeminiClient(apiKey);
  const compactPrompt = `Extract Nigerian waybill fields (no barcodes/QR).
Distinguish people's names from Nigerian towns and 36 states + FCT Abuja (e.g. "John Okafor, Aba, Abia State" => customerName: "John Okafor", destinationTown: "Aba", destinationState: "Abia").
Never assume a state capital unless written; ignore mottoes/slogans/thank-you notes (leave them out of otherDetails too); return "" or null if missing/unreadable; put ambiguous keys in uncertainFields.${
    ocrText ? `\n\nOCR TEXT:\n${ocrText}` : ''
  }`;

  const parts: Array<{ inlineData: { mimeType: string; data: string } } | { text: string }> = [];
  if (imagePart) {
    parts.push({ inlineData: imagePart });
  }
  parts.push({ text: compactPrompt });

  const callLensModel = (model: string, thinkingLevel: ThinkingLevel, timeoutMs = 8000) =>
    withTimeout(
      ai.models.generateContent({
        model,
        contents: { parts },
        config: {
          thinkingConfig: { thinkingLevel },
          responseMimeType: 'application/json',
          responseSchema: LENS_RESPONSE_SCHEMA,
        },
      }),
      timeoutMs,
      'AI waybill recognition timed out.'
    );

  const aiStart = Date.now();
  let parsed: any = null;
  try {
    const response = await callLensModel('gemini-3.5-flash-lite', ThinkingLevel.MINIMAL, 6000);
    parsed = JSON.parse((response.text || '{}').trim());
    // Accuracy safety net: if vision scan yielded zero fields from an image, confirm once with Hydrogen
    const hasAnyCoreField =
      Boolean(String(parsed?.customerName || '').trim()) ||
      Boolean(String(parsed?.destinationTown || '').trim()) ||
      Boolean(String(parsed?.destinationState || '').trim()) ||
      Boolean(String(parsed?.parcelDescription || '').trim()) ||
      Boolean(String(parsed?.phoneNumber || '').trim()) ||
      Boolean(String(parsed?.waybillRefText || '').trim());
    if (imagePart && !hasAnyCoreField) {
      const fallbackRes = await callLensModel('gemini-4-hydrogen', ThinkingLevel.LOW, 10000);
      const fallbackParsed = JSON.parse((fallbackRes.text || '{}').trim());
      if (fallbackParsed && typeof fallbackParsed === 'object') {
        parsed = fallbackParsed;
      }
    }
  } catch (primaryErr) {
    const info = classifyGeminiError(primaryErr, 'Primary recognition failed');
    if (!info.retryable) {
      // Avoid unhandled rejection warning on parallel DB promise
      void consignmentsPromise.catch(() => {});
      throw new LensHttpError(info.status, info.error);
    }
    try {
      const fallbackRes = await callLensModel('gemini-4-hydrogen', ThinkingLevel.LOW, 10000);
      parsed = JSON.parse((fallbackRes.text || '{}').trim());
    } catch (fallbackErr) {
      void consignmentsPromise.catch(() => {});
      const fbInfo = classifyGeminiError(
        fallbackErr,
        'Could not interpret structured waybill details from this capture. Please capture closer or enter fields manually.'
      );
      throw new LensHttpError(fbInfo.status === 500 ? 502 : fbInfo.status, fbInfo.error);
    }
  }
  const aiMs = Date.now() - aiStart;

  const cleanStr = (val: unknown) => (typeof val === 'string' ? val.trim() : '');
  const resolvedDest = resolveNigerianDestination({
    rawTown: cleanStr(parsed.destinationTown),
    rawState: cleanStr(parsed.destinationState),
    fallbackText: ocrText || cleanStr(parsed.transcribedText),
  });

  const extractedQuery: ExtractedWaybillQuery = {
    customerName: cleanStr(parsed.customerName),
    senderName: cleanStr(parsed.senderName),
    destinationTown: resolvedDest.town,
    destinationState: resolvedDest.state,
    parcelDescription: cleanStr(parsed.parcelDescription),
    phoneNumber: cleanStr(parsed.phoneNumber),
    quantity:
      typeof parsed.quantity === 'number' && Number.isFinite(parsed.quantity) && parsed.quantity >= 1
        ? Math.floor(parsed.quantity)
        : null,
    waybillRefText: cleanStr(parsed.waybillRefText).toUpperCase(),
    rawOcrText: cleanStr(parsed.transcribedText) || ocrText,
  };

  const allowedUncertain = new Set([
    'customerName',
    'senderName',
    'destinationTown',
    'destinationState',
    'parcelDescription',
    'phoneNumber',
    'quantity',
    'waybillRefText',
  ]);
  const uncertainFields: string[] = Array.isArray(parsed.uncertainFields)
    ? Array.from(
        new Set<string>(
          parsed.uncertainFields
            .map((v: unknown) => String(v))
            .filter((k: string) => allowedUncertain.has(k))
        )
      )
    : [];
  const warnings: string[] = Array.isArray(parsed.warnings)
    ? parsed.warnings.map((w: unknown) => String(w || '').trim()).filter(Boolean)
    : [];

  const analysisMode: 'vision' | 'ocr_text' = imagePart ? 'vision' : 'ocr_text';
  const extractedOut = {
    ...extractedQuery,
    otherDetails: cleanStr(parsed.otherDetails),
  };

  onEvent?.({
    type: 'extracted',
    analysisMode,
    extracted: extractedOut,
    uncertainFields,
    warnings,
    timings: { companyMs, aiMs },
  });

  const { rows: companyConsignments, dbFetchMs } = await consignmentsPromise;
  const matchStart = Date.now();
  const matchResult = rankConsignmentMatches(extractedQuery, companyConsignments, companyBranches);

  // Hydrate full consignment details (including photos) ONLY for matched candidate IDs
  const matchedIds = matchResult.matches.map((m) => m.consignment.id);
  if (matchedIds.length > 0) {
    const hydrated = await stoqwiseDb.getConsignmentsByIds(user.companyId, matchedIds);
    const hydratedMap = new Map(hydrated.map((c) => [c.id, c]));
    matchResult.matches = matchResult.matches.map((m) => ({
      ...m,
      consignment: hydratedMap.get(m.consignment.id) || m.consignment,
    }));
  }
  const matchMs = Date.now() - matchStart;
  const totalMs = Date.now() - totalStart;

  const timings = { companyMs, aiMs, dbFetchMs, matchMs, totalMs };

  onEvent?.({
    type: 'matches',
    matchResult,
    timings,
  });

  // Fire-and-forget audit log so DB write latency never delays the storekeeper
  void stoqwiseDb
    .createAuditLog({
      companyId: user.companyId,
      userId: user.id,
      userName: user.fullName,
      action: 'AI_WAYBILL_LENS_MATCH',
      entityType: 'CONSIGNMENT',
      entityId: matchResult.matches[0]?.consignment.id || user.companyId,
      details: `Lens scan (${imagePart ? 'vision+ocr' : 'on-device-ocr'}): ${matchResult.matches.length} candidate(s) found (${totalMs}ms)`,
    })
    .catch(() => {});

  return {
    success: true,
    analysisMode,
    extracted: extractedOut,
    uncertainFields,
    warnings,
    matchResult,
    timings,
  };
}

// Streaming NDJSON Lens Recognition Endpoint (progressive Stage 1 extracted -> Stage 2 DB matches)
app.post('/api/ai/scan-waybill-lens-stream', requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  const user = (req as any).user as User;
  let streamOpened = false;
  let clientClosed = false;
  req.on('close', () => {
    clientClosed = true;
  });

  const writeNdjson = (payload: unknown) => {
    if (clientClosed || res.writableEnded) return;
    if (!streamOpened) {
      streamOpened = true;
      res.status(200);
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();
    }
    res.write(`${JSON.stringify(payload)}\n`);
  };

  try {
    await runLensPipeline(user, req.body, (event) => {
      writeNdjson(event);
    });
    if (!clientClosed && !res.writableEnded) {
      res.end();
    }
  } catch (err) {
    if (err instanceof LensHttpError) {
      if (streamOpened) {
        writeNdjson({ type: 'error', status: err.status, error: err.message });
        return res.end();
      }
      return res.status(err.status).json({ error: err.message });
    }
    const info = classifyGeminiError(err, 'Failed to analyze waybill.');
    if (streamOpened) {
      writeNdjson({ type: 'error', status: info.status, error: info.error });
      return res.end();
    }
    return mapGeminiErrorResponse(res, err, 'Failed to analyze waybill.');
  }
});

// Backwards-compatible single-JSON Lens Recognition Endpoint
app.post('/api/ai/scan-waybill-lens', requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const payload = await runLensPipeline(user, req.body);
    return res.json(payload);
  } catch (err) {
    if (err instanceof LensHttpError) {
      return res.status(err.status).json({ error: err.message });
    }
    return mapGeminiErrorResponse(res, err, 'Failed to analyze waybill.');
  }
});

// Deterministic Manual Correction & Re-Match Endpoint (no AI call, strictly tenant/branch scoped)
app.post('/api/ai/match-waybills', requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const body = req.body || {};
    const cleanStr = (val: unknown) => (typeof val === 'string' ? val.trim().slice(0, 300) : '');

    const resolvedDest = resolveNigerianDestination({
      rawTown: cleanStr(body.destinationTown),
      rawState: cleanStr(body.destinationState),
    });

    const query: ExtractedWaybillQuery = {
      customerName: cleanStr(body.customerName),
      senderName: cleanStr(body.senderName),
      destinationTown: resolvedDest.town,
      destinationState: resolvedDest.state,
      parcelDescription: cleanStr(body.parcelDescription),
      phoneNumber: cleanStr(body.phoneNumber),
      quantity:
        body.quantity !== undefined && body.quantity !== null && body.quantity !== '' && !isNaN(Number(body.quantity))
          ? Math.max(1, Math.floor(Number(body.quantity)))
          : null,
      waybillRefText: cleanStr(body.waybillRefText).toUpperCase(),
    };

    const effectiveBranch =
      !user.permissions.canAccessAllBranches && user.branchId ? user.branchId : undefined;

    const [{ branches: companyBranches }, companyConsignments] = await Promise.all([
      getCompanyMetaForLens(user.companyId),
      stoqwiseDb.getConsignmentsForMatching(user.companyId, { branchId: effectiveBranch, limit: 1200 }),
    ]);

    const matchResult = rankConsignmentMatches(query, companyConsignments, companyBranches);
    const matchedIds = matchResult.matches.map((m) => m.consignment.id);
    if (matchedIds.length > 0) {
      const hydrated = await stoqwiseDb.getConsignmentsByIds(user.companyId, matchedIds);
      const hydratedMap = new Map(hydrated.map((c) => [c.id, c]));
      matchResult.matches = matchResult.matches.map((m) => ({
        ...m,
        consignment: hydratedMap.get(m.consignment.id) || m.consignment,
      }));
    }

    return res.json({
      success: true,
      extracted: query,
      matchResult,
    });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to match waybill details against parcel records.');
  }
});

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

          const createRes = await stoqwiseDb.createConsignment({
            ...payload,
            companyId: user.companyId,
            branchId: payload?.branchId || user.branchId || '',
            originBranchId: payload?.originBranchId || payload?.branchId || user.branchId || undefined,
            registeredByUserId: user.id,
            registeredByName: user.fullName,
            driverName: payload?.driverName ? String(payload.driverName).trim() : '',
            driverPhone: payload?.driverPhone ? String(payload.driverPhone).trim() : '',
            vehicleNumber: payload?.vehicleNumber ? String(payload.vehicleNumber).trim().toUpperCase() : '',
            waybillPaymentStatus: validWaybillStatus,
            waybillPrice:
              validWaybillStatus &&
              payload?.waybillPrice !== undefined &&
              payload?.waybillPrice !== null &&
              payload?.waybillPrice !== '' &&
              !isNaN(Number(payload.waybillPrice))
                ? Number(payload.waybillPrice)
                : undefined,
            storekeepingPaymentStatus: validStorekeepingStatus,
            storekeepingPrice:
              validStorekeepingStatus &&
              payload?.storekeepingPrice !== undefined &&
              payload?.storekeepingPrice !== null &&
              payload?.storekeepingPrice !== '' &&
              !isNaN(Number(payload.storekeepingPrice))
                ? Number(payload.storekeepingPrice)
                : undefined,
          });

          if (createRes.success && createRes.consignment) {
            const tempIds = [payload?.localId, payload?.tempId, op.id].filter(Boolean).map(String);
            for (const tid of tempIds) {
              localIdMap.set(tid, createRes.consignment.id);
            }
          }

          results.push({
            clientOpId,
            success: Boolean(createRes.success),
            status: createRes.success ? 'synced' : 'failed',
            consignment: createRes.consignment,
            resolvedId: createRes.consignment?.id,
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

// Public Company Lookup (for customer pre-registration portal, unauthenticated)
// Only returns a single company when its exact valid Company Code is entered.
// CRITICAL: Never report 404 when the database connection or query fails (returns 503 via handleRouteError).
app.get('/api/public/company/:code', async (req: Request, res: Response) => {
  try {
    const code = (req.params.code || '').trim();
    if (!code) {
      return res.status(400).json({ error: 'Company code is required.' });
    }

    const company = await stoqwiseDb.getCompanyByCode(code);
    if (!company) {
      return res.status(404).json({ error: `Transport company with code '${code}' not found.` });
    }

    const branches = await stoqwiseDb.getBranches(company.id);
    return res.json({
      success: true,
      company: {
        id: company.id,
        name: company.name,
        code: company.code || '',
        contactPhone: company.contactPhone,
        contactEmail: company.contactEmail,
        state: company.state,
        address: company.address,
      },
      branches: branches.map((b) => ({
        id: b.id,
        name: b.name,
        code: b.code,
        state: b.state,
        address: b.address,
        phone: b.phone,
      })),
    });
  } catch (err) {
    return handleRouteError(res, err, 'Unable to verify transport company code right now.');
  }
});

// Customer-Initiated Waybill Submission (Public, unauthenticated)
app.post('/api/public/waybills', async (req: Request, res: Response) => {
  try {
    const {
      companyCode,
      senderName,
      senderPhone,
      receiverName,
      receiverPhone,
      description,
      parcelCount,
      fromCity,
      toCity,
      photos,
    } = req.body;

    if (!companyCode) {
      return res.status(400).json({ error: 'Company code is required.' });
    }
    if (!description || !description.trim()) {
      return res.status(400).json({ error: 'Description of goods is required.' });
    }
    if (!fromCity || !fromCity.trim() || !toCity || !toCity.trim()) {
      return res.status(400).json({ error: 'Origin (FROM) and Destination (TO) are required.' });
    }

    const targetCompany = await stoqwiseDb.getCompanyByCode(companyCode.trim());
    if (!targetCompany) {
      return res.status(404).json({ error: `Transport company with code '${companyCode.trim()}' not found.` });
    }
    const subInfo = await stoqwiseDb.getCompanySubscriptionInfo(targetCompany.id);
    if (!subInfo || !subInfo.hasFullAccess) {
      return res.status(403).json({
        error: subInfo?.isSuspended
          ? 'This transport company account is currently suspended.'
          : 'This transport company’s STOQWISE subscription is currently inactive and cannot accept new pre-registrations.',
      });
    }

    const count = parseInt(String(parcelCount), 10);
    if (!parcelCount || isNaN(count) || count < 1 || !Number.isInteger(count)) {
      return res.status(400).json({ error: 'Please enter a valid positive number of parcels (e.g. 1, 2, 5).' });
    }

    const result = await stoqwiseDb.createCustomerWaybill({
      companyCode: companyCode.trim(),
      senderName: senderName ? senderName.trim() : '',
      senderPhone: senderPhone ? senderPhone.trim() : '',
      receiverName: receiverName ? receiverName.trim() : '',
      receiverPhone: receiverPhone ? receiverPhone.trim() : '',
      description: description.trim(),
      parcelCount: count,
      fromCity: fromCity.trim(),
      toCity: toCity.trim(),
      photos: Array.isArray(photos) ? photos : [],
    });

    if (!result.success) {
      const status = result.error?.toLowerCase().includes('not found') ? 404 : 400;
      return res.status(status).json({ error: result.error });
    }

    return res.json({
      success: true,
      consignment: result.consignment,
      company: result.company,
      message: 'Waybill pre-registered successfully. Present your Waybill Code at the station.',
    });
  } catch (err) {
    return handleRouteError(res, err, 'Server error creating customer waybill.');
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

// Storekeeper Physical Acceptance, Corrections & Storage from Stockkeeper Desk
app.post('/api/consignments/:id/accept-and-store', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!user.permissions.canRegister && !user.permissions.canEdit) {
      return res.status(403).json({ error: 'Permission denied to process consignment intake.' });
    }

    const {
      action,
      actualParcelCount,
      description,
      senderName,
      senderPhone,
      receiverName,
      receiverPhone,
      driverName,
      driverPhone,
      vehicleNumber,
      storageLocation,
      originBranchId,
      destinationBranchId,
      isDamaged,
      damageNotes,
    } = req.body;

    const result = await stoqwiseDb.acceptAndStoreConsignment(
      req.params.id,
      user.companyId,
      {
        action: action || 'store',
        actualParcelCount,
        description,
        senderName,
        senderPhone,
        receiverName,
        receiverPhone,
        driverName,
        driverPhone,
        vehicleNumber,
        storageLocation,
        branchId: originBranchId || user.branchId || '',
        originBranchId,
        destinationBranchId,
        isDamaged,
        damageNotes,
      },
      user.id,
      user.fullName
    );

    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }

    return res.json({ success: true, consignment: result.consignment });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to process consignment intake.');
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
    const { transferReference, evidenceImage, notes, billingCycle } = req.body;
    if (!evidenceImage || typeof evidenceImage !== 'string' || !evidenceImage.trim()) {
      return res.status(400).json({ error: 'Payment evidence screenshot or receipt is required.' });
    }
    const cleanImg = evidenceImage.trim();
    if (!cleanImg.startsWith('data:image/') && !cleanImg.startsWith('https://')) {
      return res.status(400).json({ error: 'Invalid payment evidence format. Upload a valid screenshot image.' });
    }

    const cycle: 'monthly' | 'annual' = billingCycle === 'annual' ? 'annual' : 'monthly';
    const payment = await stoqwiseDb.submitSubscriptionPayment({
      companyId: user.companyId,
      userId: user.id,
      userName: user.fullName,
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
    const { monthlyPriceNgn, annualPriceNgn, applyMode, confirmed, notes } = req.body;
    const result = await stoqwiseDb.adminUpdatePricing({
      monthlyPriceNgn: Number(monthlyPriceNgn),
      annualPriceNgn: Number(annualPriceNgn),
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
    const { subscriptionStatus, subscriptionPlanType, subscriptionEndsAt, extendDays } = req.body;
    const company = await stoqwiseDb.adminUpdateCompanySubscription({
      companyId: req.params.id,
      subscriptionStatus,
      subscriptionPlanType,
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
    const { billingCycle, amountNgn, paymentReference, notes, paymentDate } = req.body;
    const result = await stoqwiseDb.adminRecordManualPayment({
      companyId: req.params.id,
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
// STOQWISE SMS CENTRE: COMPANY ROUTES
// ==========================================

function canManageSmsCentre(user: User): boolean {
  return user.role === 'admin' || user.role === 'manager' || !!user.permissions?.canManageSettings;
}

function getRequestBaseUrl(req: Request): string {
  const host = req.get('host') || '';
  if (!host) return (process.env.APP_URL || '').trim();
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const protocol = forwardedProto || req.protocol || 'https';
  return `${protocol}://${host}`;
}

app.get('/api/sms-centre/dashboard', requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const requestedBranch = req.query.branchId ? String(req.query.branchId) : undefined;
    const effectiveBranch = !user.permissions.canAccessAllBranches && user.branchId
      ? user.branchId
      : requestedBranch;
    const dashboard = await smsEngine.getCompanyDashboard(user.companyId, effectiveBranch, getRequestBaseUrl(req));
    return res.json({ success: true, ...dashboard });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load SMS Centre dashboard.');
  }
});

app.put('/api/sms-centre/settings', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!canManageSmsCentre(user)) {
      return res.status(403).json({ error: 'Administrator or manager access required to configure SMS Centre.' });
    }
    const settings = await smsEngine.updateCompanySettings(user.companyId, user.id, user.fullName, req.body || {});
    return res.json({ success: true, settings });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to update SMS Centre settings.');
  }
});

app.put('/api/sms-centre/templates/:eventType', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!canManageSmsCentre(user)) {
      return res.status(403).json({ error: 'Administrator or manager access required to edit SMS templates.' });
    }
    const result = await smsEngine.saveTemplate({
      companyId: user.companyId,
      eventType: req.params.eventType as SmsEventType,
      templateBody: String(req.body?.templateBody || ''),
      isActive: req.body?.isActive,
      userId: user.id,
      userName: user.fullName,
    });
    if (!result.success) {
      return res.status(400).json({ error: result.error || 'Invalid SMS template.' });
    }
    return res.json({ success: true, template: result.template });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to save SMS template.');
  }
});

app.post('/api/sms-centre/test-sms', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!canManageSmsCentre(user)) {
      return res.status(403).json({ error: 'Administrator or manager access required to queue test SMS.' });
    }
    const result = await smsEngine.queueTestSms({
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
    return res.json({ success: true, message: result.message });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to queue test SMS.');
  }
});

app.get('/api/sms-centre/messages', requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const requestedBranch = req.query.branchId ? String(req.query.branchId) : undefined;
    const effectiveBranch = !user.permissions.canAccessAllBranches && user.branchId
      ? user.branchId
      : requestedBranch;
    const data = await smsEngine.listCompanyMessages({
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
    return handleRouteError(res, err, 'Failed to load SMS messages.');
  }
});

app.get('/api/sms-centre/messages/:id/attempts', requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const attempts = await smsEngine.getMessageAttempts(user.companyId, req.params.id);
    return res.json({ success: true, attempts });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load SMS retry attempts.');
  }
});

app.post('/api/sms-centre/messages/retry', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!canManageSmsCentre(user) && !user.permissions.canEdit) {
      return res.status(403).json({ error: 'Permission denied to retry SMS messages.' });
    }
    const messageIds = Array.isArray(req.body?.messageIds) ? req.body.messageIds.map(String) : undefined;
    const result = await smsEngine.retryMessages({
      companyId: user.companyId,
      messageIds,
      userId: user.id,
      userName: user.fullName,
    });
    return res.json({ success: true, ...result });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to retry failed SMS messages.');
  }
});

app.get('/api/sms-centre/bulk-arrival/candidates', requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const requestedBranch = req.query.branchId ? String(req.query.branchId) : undefined;
    const effectiveBranch =
      !user.permissions.canAccessAllBranches && user.branchId ? user.branchId : requestedBranch;
    const data = await smsEngine.getBulkArrivalCandidates({
      companyId: user.companyId,
      branchId: effectiveBranch,
      search: req.query.search ? String(req.query.search) : undefined,
    });
    return res.json({ success: true, ...data });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load arrived parcels for bulk SMS.');
  }
});

app.post('/api/sms-centre/bulk-arrival/send', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!canManageSmsCentre(user) && !user.permissions.canEdit && !user.permissions.canRegister) {
      return res.status(403).json({ error: 'Permission denied to send bulk arrival SMS notifications.' });
    }
    const requestedBranch = req.body?.branchId ? String(req.body.branchId) : undefined;
    const effectiveBranch =
      !user.permissions.canAccessAllBranches && user.branchId ? user.branchId : requestedBranch;

    const result = await smsEngine.sendBulkArrivalSms({
      companyId: user.companyId,
      branchId: effectiveBranch,
      consignmentIds: Array.isArray(req.body?.consignmentIds) ? req.body.consignmentIds.map(String) : [],
      branchAddressOverride: req.body?.branchAddressOverride ? String(req.body.branchAddressOverride) : undefined,
      customTemplate: req.body?.customTemplate ? String(req.body.customTemplate) : undefined,
      skipAlreadyNotified: req.body?.skipAlreadyNotified !== false,
      userId: user.id,
      userName: user.fullName,
    });
    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }
    return res.json(result);
  } catch (err) {
    return handleRouteError(res, err, 'Failed to dispatch bulk arrival SMS.');
  }
});

// Branch-level contact & physical address editor (retains company name read-only; strictly isolates branch edits)
app.put('/api/sms-centre/branch-profile', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const requestedBranchId = String(req.body?.branchId || user.branchId || '').trim();
    if (!requestedBranchId) {
      return res.status(400).json({ error: 'Target branch ID is required.' });
    }
    if (!user.permissions.canAccessAllBranches && user.branchId && requestedBranchId !== user.branchId) {
      return res.status(403).json({ error: 'You can only update the physical address and phone number of your assigned branch.' });
    }

    const address = String(req.body?.address ?? '').trim();
    const phone = String(req.body?.phone ?? '').trim();
    if (!address && !phone) {
      return res.status(400).json({ error: 'Branch address or contact phone number is required.' });
    }

    const updated = await stoqwiseDb.updateBranch(
      requestedBranchId,
      {
        ...(req.body?.address !== undefined ? { address } : {}),
        ...(req.body?.phone !== undefined ? { phone } : {}),
      },
      user.companyId
    );
    if (!updated) {
      return res.status(404).json({ error: 'Branch not found in your company.' });
    }

    await stoqwiseDb.createAuditLog({
      companyId: user.companyId,
      userId: user.id,
      userName: user.fullName,
      action: 'BRANCH_SMS_CONTACT_UPDATED',
      entityType: 'BRANCH',
      entityId: updated.id,
      details: `Updated branch '${updated.name}' SMS contact address/phone.`,
    });

    return res.json({ success: true, branch: updated });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to update branch contact details.');
  }
});

app.post('/api/sms-centre/gateways/pair-init', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!canManageSmsCentre(user)) {
      return res.status(403).json({ error: 'Administrator or manager access required to pair an Android phone gateway.' });
    }
    const deviceName = String(req.body?.deviceName || '').trim() || 'Company Android Phone';
    const branchId = req.body?.branchId ? String(req.body.branchId) : undefined;
    const replacesGatewayId = req.body?.replacesGatewayId ? String(req.body.replacesGatewayId) : undefined;
    const result = await smsEngine.initiateGatewayPairing({
      companyId: user.companyId,
      branchId,
      deviceName,
      replacesGatewayId,
      userId: user.id,
      userName: user.fullName,
    });

    const host = req.get('host') || 'localhost:3000';
    const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'http';
    const serverUrl = `${protocol}://${host}`;
    const pairingUri = `stoqwise-sms://pair?server=${encodeURIComponent(serverUrl)}&code=${encodeURIComponent(result.pairingCode)}`;

    return res.json({
      success: true,
      ...result,
      serverUrl,
      pairingUri,
    });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to generate Android gateway pairing code.');
  }
});

app.post('/api/sms-centre/gateways/:id/disconnect', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!canManageSmsCentre(user)) {
      return res.status(403).json({ error: 'Administrator or manager access required to manage Android gateways.' });
    }
    const result = await smsEngine.disconnectOrRevokeGateway({
      companyId: user.companyId,
      gatewayId: req.params.id,
      userId: user.id,
      userName: user.fullName,
      revokeToken: !!req.body?.revokeToken,
    });
    if (!result.success) {
      return res.status(404).json({ error: result.error });
    }
    return res.json({ success: true, gateway: result.gateway });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to update Android gateway connection.');
  }
});

app.post('/api/sms-centre/sender-applications', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!canManageSmsCentre(user)) {
      return res.status(403).json({ error: 'Administrator or manager access required to apply for sender identity.' });
    }
    const result = await smsEngine.submitSenderApplication({
      companyId: user.companyId,
      branchId: req.body?.branchId ? String(req.body.branchId) : undefined,
      scopeType: req.body?.scopeType === 'branch' ? 'branch' : 'company',
      companyAddress: String(req.body?.companyAddress || ''),
      contactPersonName: String(req.body?.contactPersonName || ''),
      contactPhone: String(req.body?.contactPhone || ''),
      requestedSenderId: String(req.body?.requestedSenderId || ''),
      supportingDocs: Array.isArray(req.body?.supportingDocs) ? req.body.supportingDocs : [],
      userId: user.id,
      userName: user.fullName,
    });
    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }
    return res.json({ success: true, application: result.application });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to submit sender identity application.');
  }
});

// ==========================================
// STOQWISE SMS CENTRE: STOQWISE GATEWAY BRIDGE ROUTES
// ==========================================

app.get('/api/sms-centre/gateway', requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const summary = await smsEngine.getCompanyStoqwiseGatewaySummary(user.companyId, getRequestBaseUrl(req));
    return res.json({ success: true, ...summary });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load STOQWISE Gateway connection state.');
  }
});

app.post('/api/sms-centre/gateway/connect', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!canManageSmsCentre(user)) {
      return res.status(403).json({ error: 'Administrator or manager access required to connect STOQWISE SMS Gateway.' });
    }
    const { apiKey, preferredDeviceId } = req.body || {};
    const result = await smsEngine.connectStoqwiseGateway({
      companyId: user.companyId,
      apiKey: String(apiKey || ''),
      webhookBaseUrl: getRequestBaseUrl(req),
      preferredDeviceId: preferredDeviceId ? String(preferredDeviceId) : undefined,
      userId: user.id,
      userName: user.fullName,
    });
    if (!result.success) {
      return res.status(result.statusCode || 400).json({ error: result.error });
    }
    return res.json({ success: true, stoqwiseGateway: result.stoqwiseGateway });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to connect STOQWISE SMS Gateway.');
  }
});

app.post('/api/sms-centre/gateway/sync', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const result = await smsEngine.syncStoqwiseGatewayDevices({
      companyId: user.companyId,
      webhookBaseUrl: getRequestBaseUrl(req),
    });
    if (!result.success) {
      return res.status(400).json({ error: result.error, stoqwiseGateway: result.stoqwiseGateway });
    }
    return res.json({ success: true, stoqwiseGateway: result.stoqwiseGateway });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to refresh STOQWISE Gateway devices.');
  }
});

app.put('/api/sms-centre/gateway/device', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!canManageSmsCentre(user)) {
      return res.status(403).json({ error: 'Administrator or manager access required to change STOQWISE Gateway device.' });
    }
    const { deviceId } = req.body || {};
    if (!deviceId) {
      return res.status(400).json({ error: 'Device ID is required.' });
    }
    const result = await smsEngine.selectStoqwiseGatewayDevice({
      companyId: user.companyId,
      deviceId: String(deviceId),
      webhookBaseUrl: getRequestBaseUrl(req),
      userId: user.id,
      userName: user.fullName,
    });
    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }
    return res.json({ success: true, stoqwiseGateway: result.stoqwiseGateway });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to update selected STOQWISE Gateway device.');
  }
});

app.post('/api/sms-centre/gateway/disconnect', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!canManageSmsCentre(user)) {
      return res.status(403).json({ error: 'Administrator or manager access required to disconnect STOQWISE Gateway.' });
    }
    const result = await smsEngine.disconnectStoqwiseGateway({
      companyId: user.companyId,
      userId: user.id,
      userName: user.fullName,
      webhookBaseUrl: getRequestBaseUrl(req),
    });
    return res.json({ success: true, stoqwiseGateway: result.stoqwiseGateway });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to disconnect STOQWISE Gateway.');
  }
});

app.post('/api/sms-centre/gateway/register-webhook', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!canManageSmsCentre(user)) {
      return res.status(403).json({ error: 'Administrator or manager access required to register gateway webhook.' });
    }
    const baseUrl = req.body?.baseUrl ? String(req.body.baseUrl).trim() : getRequestBaseUrl(req);
    const result = await smsEngine.registerStoqwiseGatewayWebhook({
      companyId: user.companyId,
      webhookBaseUrl: baseUrl,
      userId: user.id,
      userName: user.fullName,
    });
    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }
    return res.json({ success: true, stoqwiseGateway: result.stoqwiseGateway });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to register STOQWISE Gateway webhook.');
  }
});

app.get('/api/sms-centre/gateway/webhook-secret', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!canManageSmsCentre(user)) {
      return res.status(403).json({ error: 'Administrator or manager access required to view webhook signing secret.' });
    }
    const signingSecret = await smsEngine.getStoqwiseGatewayWebhookSecretForManage(user.companyId);
    return res.json({ success: true, signingSecret });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to retrieve webhook signing secret.');
  }
});

app.post('/api/sms-centre/gateway/webhook-secret/rotate', requireAuth, requireActiveSubscription, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    if (!canManageSmsCentre(user)) {
      return res.status(403).json({ error: 'Administrator or manager access required to rotate webhook secret.' });
    }
    const result = await smsEngine.rotateStoqwiseGatewayWebhookSecret({
      companyId: user.companyId,
      baseUrl: getRequestBaseUrl(req),
      userId: user.id,
      userName: user.fullName,
    });
    return res.json(result);
  } catch (err) {
    return handleRouteError(res, err, 'Failed to rotate webhook signing secret.');
  }
});

app.post('/api/sms-centre/gateway/sync-statuses', requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
  try {
    const user = (req as any).user as User;
    const updatedCount = await smsEngine.syncPendingStoqwiseGatewayStatuses(user.companyId);
    const queueRes = await smsEngine.processCompanyStoqwiseGatewayQueue(user.companyId);
    return res.json({ success: true, updatedCount, ...queueRes });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to synchronize STOQWISE Gateway message statuses.');
  }
});

// Signed STOQWISE Gateway Webhook Receiver (HMAC-SHA256 + 300s timestamp replay guard)
app.post('/api/webhooks/stoqwise-gateway/:companyId', async (req: Request, res: Response) => {
  try {
    const companyId = String(req.params.companyId || '').trim();
    const signatureHeader =
      (req.headers['x-stoqwise-signature'] as string | undefined) ||
      (req.headers['X-Stoqwise-Signature'] as string | undefined);
    const timestampHeader =
      (req.headers['x-stoqwise-timestamp'] as string | undefined) ||
      (req.headers['X-Stoqwise-Timestamp'] as string | undefined);
    const rawBodyBuf = (req as any).rawBody as Buffer | undefined;
    const rawBody = rawBodyBuf ? rawBodyBuf.toString('utf8') : JSON.stringify(req.body || {});

    const result = await smsEngine.handleStoqwiseGatewayWebhook({
      companyId,
      signatureHeader,
      timestampHeader,
      rawBody,
      parsedBody: req.body,
    });

    return res.status(result.statusCode).json({
      success: result.ok,
      status: result.status,
      matchedMessageId: result.matchedMessageId,
      error: result.error,
    });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to process STOQWISE Gateway webhook event.');
  }
});

// ==========================================
// ANDROID SMS GATEWAY DEVICE PROTOCOL ROUTES
// ==========================================

async function requireGatewayDevice(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const authResult = await smsEngine.authenticateGatewayToken(token);
  if (!authResult.gateway) {
    return res.status(authResult.statusCode || 401).json({ error: authResult.error || 'Unauthorized gateway device.' });
  }
  (req as any).gateway = authResult.gateway;
  next();
}

app.post('/api/sms-gateway/device/pair', async (req: Request, res: Response) => {
  try {
    const result = await smsEngine.completeGatewayPairing({
      pairingCode: String(req.body?.pairingCode || ''),
      deviceName: req.body?.deviceName ? String(req.body.deviceName) : undefined,
      deviceModel: req.body?.deviceModel ? String(req.body.deviceModel) : undefined,
      androidVersion: req.body?.androidVersion ? String(req.body.androidVersion) : undefined,
      appVersion: req.body?.appVersion ? String(req.body.appVersion) : undefined,
      simSlotLabel: req.body?.simSlotLabel ? String(req.body.simSlotLabel) : undefined,
      simCarrier: req.body?.simCarrier ? String(req.body.simCarrier) : undefined,
      simPhoneNumber: req.body?.simPhoneNumber ? String(req.body.simPhoneNumber) : undefined,
      smsPermissionGranted: !!req.body?.smsPermissionGranted,
      simAvailable: !!req.body?.simAvailable,
      batteryLevel: req.body?.batteryLevel !== undefined ? Number(req.body.batteryLevel) : undefined,
      networkType: req.body?.networkType ? String(req.body.networkType) : undefined,
    });
    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }
    return res.json(result);
  } catch (err) {
    return handleRouteError(res, err, 'Failed to pair Android SMS gateway device.');
  }
});

app.post('/api/sms-gateway/device/heartbeat', requireGatewayDevice, async (req: Request, res: Response) => {
  try {
    const gateway = (req as any).gateway;
    const updated = await smsEngine.recordGatewayHeartbeat(gateway, req.body || {});
    return res.json({ success: true, gateway: updated });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to record gateway heartbeat.');
  }
});

app.get('/api/sms-gateway/device/poll', requireGatewayDevice, async (req: Request, res: Response) => {
  try {
    const gateway = (req as any).gateway;
    const pollResult = await smsEngine.pollNextJobForGateway(gateway);
    return res.json({ success: true, ...pollResult });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to poll SMS dispatch queue.');
  }
});

app.post('/api/sms-gateway/device/report', requireGatewayDevice, async (req: Request, res: Response) => {
  try {
    const gateway = (req as any).gateway;
    const { messageId, outcome, errorCode, errorMessage, permanentFailure, carrierReportRaw } = req.body || {};
    if (!messageId || !['sent', 'delivered', 'failed', 'unknown'].includes(String(outcome))) {
      return res.status(400).json({ error: 'Valid messageId and outcome (sent | delivered | failed | unknown) are required.' });
    }
    const result = await smsEngine.reportJobOutcome({
      gateway,
      messageId: String(messageId),
      outcome,
      errorCode: errorCode ? String(errorCode) : undefined,
      errorMessage: errorMessage ? String(errorMessage) : undefined,
      permanentFailure: !!permanentFailure,
      carrierReportRaw: carrierReportRaw ? String(carrierReportRaw) : undefined,
    });
    if (!result.success) {
      return res.status(result.statusCode || 400).json({ error: result.error });
    }
    return res.json({ success: true, message: result.message });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to record SMS delivery outcome.');
  }
});

// ==========================================
// SUPER ADMIN SMS CENTRE MONITOR ROUTES
// ==========================================

app.get('/api/admin/sms-centre/overview', requirePlatformAdmin, async (_req: Request, res: Response) => {
  try {
    const data = await smsEngine.getAdminSmsOverview(true);
    return res.json({ success: true, ...data });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to load platform SMS Centre monitor.');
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
// VITE DEV SERVER / PRODUCTION STATIC SERVE
// ==========================================

// Return JSON 404 for unknown API paths rather than SPA HTML
app.all('/api/*', (_req: Request, res: Response) => {
  return res.status(404).json({ error: 'API endpoint not found.' });
});

async function startServer() {
  app.use('/admin', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    next();
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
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
          maxAge: '1d',
        })
      );

      const sendSpaIndex = (_req: Request, res: Response) => {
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
  });

  // Background sweep for SMS Centre queues, expired Gateway leases, and pending webhook retries (every 60s)
  const interval = setInterval(() => {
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
