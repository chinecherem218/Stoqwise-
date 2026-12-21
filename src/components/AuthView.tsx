import React, { useState, useEffect, useCallback, useRef } from 'react';
import { safeApiHref } from '../utils/api';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  onAuthStateChanged,
  signOut,
} from 'firebase/auth';
import { auth } from '../lib/firebase';
import { useAuth, REMEMBERED_CREDENTIALS_KEY } from '../context/AuthContext';
import { NIGERIAN_STATES, CURRENT_POLICY_VERSIONS } from '../types';
import {
  Package,
  Building2,
  Lock,
  Mail,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  ChevronDown,
  Search,
  ShieldCheck,
  RefreshCw,
  Download,
  Loader2,
  X,
} from 'lucide-react';
import { Footer } from './Footer';
import { OfflineIndicator, PWAInstallButton } from '../hooks/usePWAInstall';
import { isPlaceholderAddress } from '../utils/collectionAddressUtils';

interface AuthViewProps {
  onOpenCustomerPortal?: () => void;
  onNavigateToPolicy?: (doc: 'terms' | 'privacy', fromRegister?: boolean) => void;
  initialMode?: 'login' | 'register' | 'recover';
  initialReferralCode?: string;
}

const REG_DRAFT_STORAGE_KEY = 'stoqwise_reg_draft';
const REG_REF_STORAGE_KEY = 'stoqwise_reg_referral_code';

const INPUT_CLASS =
  'w-full px-3.5 py-2.5 min-h-[44px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm font-medium text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-3 focus:ring-[#2457D6]/15 transition-all';

const ICON_INPUT_CLASS =
  'w-full pl-10 pr-3.5 py-2.5 min-h-[44px] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm font-medium text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-3 focus:ring-[#2457D6]/15 transition-all';

function loadSavedDraft(): Record<string, any> {
  try {
    const raw = sessionStorage.getItem(REG_DRAFT_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export const AuthView: React.FC<AuthViewProps> = ({
  onOpenCustomerPortal,
  onNavigateToPolicy,
  initialMode = 'login',
  initialReferralCode = '',
}) => {
  const { login, registerCompany, recoverPassword } = useAuth();

  const [mode, setMode] = useState<'login' | 'register' | 'recover'>(initialMode);
  const [apkChecking, setApkChecking] = useState(false);
  const [apkNotice, setApkNotice] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  // Login Form
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);

  // Register Form (draft restored safely; passwords are never persisted)
  const initialDraft = React.useMemo(() => loadSavedDraft(), []);
  const urlRefOnLoad = React.useMemo(() => {
    if (typeof window === 'undefined') return '';
    return (new URLSearchParams(window.location.search).get('ref') || '').trim().toUpperCase();
  }, []);

  const [companyName, setCompanyName] = useState<string>(initialDraft.companyName || '');
  const [customCompanyCode, setCustomCompanyCode] = useState<string>(initialDraft.customCompanyCode || '');
  const [companyAddress, setCompanyAddress] = useState<string>(initialDraft.companyAddress || '');
  const [companyState, setCompanyState] = useState<string>(initialDraft.companyState || 'Lagos');
  const [stateDropdownOpen, setStateDropdownOpen] = useState(false);
  const [stateSearchQuery, setStateSearchQuery] = useState('');
  const [contactPhone, setContactPhone] = useState<string>(initialDraft.contactPhone || '');
  const [adminFullName, setAdminFullName] = useState<string>(initialDraft.adminFullName || '');
  const [adminEmail, setAdminEmail] = useState<string>(initialDraft.adminEmail || '');
  const [referralCode, setReferralCode] = useState<string>(() => {
    if (urlRefOnLoad) return urlRefOnLoad;
    if (initialReferralCode) return initialReferralCode.trim().toUpperCase();
    return initialDraft.referralCode || '';
  });
  const [referralCheckState, setReferralCheckState] = useState<{
    status: 'idle' | 'checking' | 'valid' | 'invalid';
    referrerUsername?: string;
    message?: string;
  }>({ status: 'idle' });
  const [adminPassword, setAdminPassword] = useState('');
  const [adminPasswordConfirm, setAdminPasswordConfirm] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState<boolean>(!!initialDraft.acceptedTerms);
  const [acceptedPrivacy, setAcceptedPrivacy] = useState<boolean>(!!initialDraft.acceptedPrivacy);

  // Email verification state
  const [otpStatus, setOtpStatus] = useState<'idle' | 'sending' | 'sent' | 'failed' | 'verified' | 'pending_existing'>(() =>
    initialDraft.otpSent ? 'sent' : 'idle'
  );
  const [otpSent, setOtpSent] = useState<boolean>(!!initialDraft.otpSent);
  const [otpCooldown, setOtpCooldown] = useState<number>(() => {
    if (initialDraft.otpCooldownUntil) {
      const rem = Math.ceil((Number(initialDraft.otpCooldownUntil) - Date.now()) / 1000);
      return rem > 0 ? rem : 0;
    }
    return 0;
  });
  const [otpSending, setOtpSending] = useState(false);
  const [otpVerifying, setOtpVerifying] = useState(false);
  const [otpMessage, setOtpMessage] = useState<string | null>(initialDraft.otpMessage || null);
  const [otpSendError, setOtpSendError] = useState<string | null>(null);
  const [firebaseIdToken, setFirebaseIdToken] = useState<string | null>(null);
  const passwordInputRef = useRef<HTMLInputElement | null>(null);

  // Recovery Form
  const [recoverEmail, setRecoverEmail] = useState('');
  const [recoverNewPassword, setRecoverNewPassword] = useState('');
  const [recoverResetSent, setRecoverResetSent] = useState(false);
  const [recoverSending, setRecoverSending] = useState(false);
  const [defaultTrialDays, setDefaultTrialDays] = useState<number>(14);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/public/trial-config')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (typeof data?.trialDays === 'number' && data.trialDays > 0) {
          setDefaultTrialDays(data.trialDays);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(REMEMBERED_CREDENTIALS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.email) {
          setLoginEmail(parsed.email);
        }
      }
      if (typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        const ref = (params.get('ref') || initialReferralCode || '').trim().toUpperCase();
        if (ref) {
          setReferralCode(ref);
          sessionStorage.setItem(REG_REF_STORAGE_KEY, ref);
          setMode('register');
        }
      }
    } catch (e) {
      console.error('Error loading remembered credentials:', e);
    }
  }, [initialReferralCode]);

  // Persist non-password registration draft + referral code across page refreshes, Terms/Privacy views, and email verification
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const trimmedRef = referralCode.trim().toUpperCase();
      if (trimmedRef) {
        sessionStorage.setItem(REG_REF_STORAGE_KEY, trimmedRef);
      } else {
        sessionStorage.removeItem(REG_REF_STORAGE_KEY);
      }

      sessionStorage.setItem(
        REG_DRAFT_STORAGE_KEY,
        JSON.stringify({
          companyName,
          customCompanyCode,
          companyAddress,
          companyState,
          contactPhone,
          adminFullName,
          adminEmail,
          referralCode: trimmedRef,
          acceptedTerms,
          acceptedPrivacy,
          otpSent,
          otpMessage,
          otpCooldownUntil: otpCooldown > 0 ? Date.now() + otpCooldown * 1000 : 0,
        })
      );
    } catch {
      // ignore storage errors
    }
  }, [
    companyName,
    customCompanyCode,
    companyAddress,
    companyState,
    contactPhone,
    adminFullName,
    adminEmail,
    referralCode,
    acceptedTerms,
    acceptedPrivacy,
    otpSent,
    otpMessage,
    otpCooldown,
  ]);

  // Keep /register?ref=... URL synchronized while registering so browser refresh always keeps the referral code
  useEffect(() => {
    if (typeof window === 'undefined' || mode !== 'register') return;
    const pathname = window.location.pathname.toLowerCase();
    if (pathname === '/terms' || pathname === '/privacy' || pathname === '/about' || pathname === '/about/') return;
    const cleanRef = referralCode.trim().toUpperCase();
    const desiredPath = cleanRef ? `/register?ref=${encodeURIComponent(cleanRef)}` : '/register';
    const currentFull = `${window.location.pathname}${window.location.search}`;
    if (currentFull !== desiredPath && window.history?.replaceState) {
      window.history.replaceState({}, '', desiredPath);
    }
  }, [mode, referralCode]);

  // Validate referral code against the database whenever present
  useEffect(() => {
    const cleanRef = referralCode.trim().toUpperCase();
    if (mode !== 'register' || !cleanRef) {
      setReferralCheckState({ status: 'idle' });
      return;
    }

    let active = true;
    setReferralCheckState({ status: 'checking' });
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/public/referrals/validate?code=${encodeURIComponent(cleanRef)}`);
        const data = await res.json();
        if (!active) return;
        if (res.ok && data.valid) {
          setReferralCheckState({
            status: 'valid',
            referrerUsername: data.referrerUsername,
            message: `Verified referral code — invited by @${data.referrerUsername}`,
          });
        } else {
          setReferralCheckState({
            status: 'invalid',
            message: data.error || 'This referral code is invalid or not yet approved.',
          });
        }
      } catch {
        if (active) {
          setReferralCheckState({ status: 'idle' });
        }
      }
    }, 300);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [referralCode, mode]);

  useEffect(() => {
    if (otpCooldown <= 0) return;
    const t = setInterval(() => {
      setOtpCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(t);
  }, [otpCooldown]);

  const syncFirebaseVerification = useCallback(async (expectedEmail: string, quiet = true): Promise<string | null> => {
    const cleanEmail = expectedEmail.trim().toLowerCase();
    const currentUser = auth.currentUser;
    if (!currentUser || !cleanEmail || (currentUser.email || '').toLowerCase() !== cleanEmail) {
      return null;
    }

    try {
      await currentUser.reload();
      if (currentUser.emailVerified) {
        const token = await currentUser.getIdToken(true);
        setFirebaseIdToken(token);
        setOtpSent(true);
        setOtpStatus('verified');
        setOtpSendError(null);
        setOtpMessage('Email verified and ready for registration.');
        return token;
      }
      if (!quiet) {
        setError('Your email is not verified yet. Please click the verification link in your inbox (check spam folder too), then tap Check Verification.');
      }
    } catch {
      if (!quiet) {
        setError('Unable to check verification status right now. Please try again.');
      }
    }
    return null;
  }, []);

  // Automatically restore Firebase verification state on load / page refresh
  useEffect(() => {
    if (mode !== 'register') return;
    const unsubscribe = onAuthStateChanged(auth, (fbUser) => {
      const cleanEmail = adminEmail.trim().toLowerCase();
      if (fbUser && cleanEmail && (fbUser.email || '').toLowerCase() === cleanEmail) {
        syncFirebaseVerification(cleanEmail, true);
      }
    });
    return () => unsubscribe();
  }, [mode, adminEmail, syncFirebaseVerification]);

  // Background poll every 3s while awaiting verification link click
  useEffect(() => {
    if (mode !== 'register' || otpStatus !== 'sent' || firebaseIdToken) return;
    const cleanEmail = adminEmail.trim().toLowerCase();
    if (!cleanEmail) return;
    const timer = setInterval(() => {
      syncFirebaseVerification(cleanEmail, true);
    }, 3000);
    return () => clearInterval(timer);
  }, [mode, otpStatus, firebaseIdToken, adminEmail, syncFirebaseVerification]);

  const suggestedCode = React.useMemo(() => {
    if (!companyName.trim()) return '';
    const clean = companyName.replace(/[^\w\s]/gi, ' ').trim();
    const words = clean.split(/\s+/).filter(
      (w) =>
        ![
          'ltd',
          'limited',
          'plc',
          'logistics',
          'transport',
          'express',
          'motors',
          'services',
          'co',
          'company',
        ].includes(w.toLowerCase())
    );
    let p = '';
    if (words.length >= 2) p = words.slice(0, 4).map((w) => w[0].toUpperCase()).join('');
    if (!p || p.length < 2) p = clean.replace(/\s+/g, '').slice(0, 3).toUpperCase();
    return `${p || 'TRN'}-NG`;
  }, [companyName]);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const result = await login(loginEmail.trim(), loginPassword, rememberMe);
      if (!result.success) {
        setError(result.error || 'Invalid credentials');
      }
    } catch (err: any) {
      setError(err.message || 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  const sanitizeAuthErrorMessage = (msg: string, fallback: string): string => {
    const clean = String(msg || '').trim();
    if (!clean) return fallback;
    if (/DB_TIMEOUT|auth\/internal-error|auth\/network-request-failed|ETIMEDOUT|ECONNRESET|failed to fetch/i.test(clean)) {
      return 'Network error—please check your connection and try again.';
    }
    if (/firebase|auth\//i.test(clean)) {
      return fallback;
    }
    return clean;
  };

  const formatFirebaseAuthError = (err: any): string => {
    const code = String(err?.code || '');
    const rawMsg = String(err?.message || '');
    if (code === 'auth/operation-not-allowed') {
      return 'Email verification is temporarily unavailable. Please try again later or contact support.';
    }
    if (code === 'auth/invalid-email') {
      return 'Please enter a valid administrator email address.';
    }
    if (code === 'auth/weak-password') {
      return 'Password must be at least 6 characters long.';
    }
    if (code === 'auth/too-many-requests') {
      return 'Too many verification requests. Please wait a minute and check your inbox or spam folder before trying again.';
    }
    if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
      return 'A verification link was already sent to this email—check your inbox or spam folder. Enter the same password you used before and tap Resend Link, or send a fresh reset link below.';
    }
    if (
      code === 'auth/network-request-failed' ||
      code === 'auth/internal-error' ||
      /DB_TIMEOUT|timeout|network|fetch|internal/i.test(rawMsg)
    ) {
      return 'Network error—please check your connection and try again.';
    }
    return sanitizeAuthErrorMessage(
      rawMsg,
      'Could not send the verification email right now. Please try again.'
    );
  };

  const handleSendPendingResetLink = async () => {
    setError(null);
    setOtpSendError(null);
    const cleanEmail = adminEmail.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Enter a valid administrator email address first.');
      return;
    }
    setOtpSending(true);
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      setOtpSent(true);
      setOtpStatus('sent');
      setOtpCooldown(60);
      setOtpMessage(
        `A fresh email link has been sent to ${cleanEmail}. Open your inbox (or spam folder), set your password from the link, then enter that password above and tap "I Have Verified My Email".`
      );
    } catch (err: any) {
      const failMsg = formatFirebaseAuthError(err);
      setOtpSendError(failMsg);
      setOtpStatus('failed');
      setError(failMsg);
    } finally {
      setOtpSending(false);
    }
  };

  const handleSendVerificationEmail = async () => {
    setError(null);
    setOtpMessage(null);
    setOtpSendError(null);

    const cleanEmail = adminEmail.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      const msg = 'Enter a valid administrator email address before requesting a verification link.';
      setOtpSendError(msg);
      setOtpStatus('failed');
      setError(msg);
      return;
    }

    if (!adminPassword || adminPassword.length < 6) {
      const msg = 'Enter your Password (at least 6 characters) before sending your verification link.';
      setOtpSendError(msg);
      setOtpStatus('failed');
      setError(msg);
      passwordInputRef.current?.focus();
      return;
    }

    if (adminPasswordConfirm && adminPassword !== adminPasswordConfirm) {
      const msg = 'Password confirmation does not match.';
      setOtpSendError(msg);
      setOtpStatus('failed');
      setError(msg);
      return;
    }

    setOtpSending(true);
    setOtpStatus('sending');
    try {
      // 1. Check Cloud SQL first so existing STOQWISE accounts are caught cleanly
      const checkRes = await fetch('/api/auth/check-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail }),
      });
      const checkData = await checkRes.json();
      if (!checkRes.ok || !checkData.available) {
        const takenMsg = checkData.error || 'An account with this email address already exists.';
        setOtpSendError(takenMsg);
        setOtpStatus('failed');
        setError(takenMsg);
        return;
      }

      // 2. If already signed into this Firebase user, check or resend
      let fbUser =
        auth.currentUser && (auth.currentUser.email || '').toLowerCase() === cleanEmail
          ? auth.currentUser
          : null;

      if (!fbUser) {
        try {
          const cred = await createUserWithEmailAndPassword(auth, cleanEmail, adminPassword);
          fbUser = cred.user;
        } catch (createErr: any) {
          if (createErr?.code === 'auth/email-already-in-use') {
            const signInCred = await signInWithEmailAndPassword(auth, cleanEmail, adminPassword);
            fbUser = signInCred.user;
          } else {
            throw createErr;
          }
        }
      }

      await fbUser.reload();
      if (fbUser.emailVerified) {
        const token = await fbUser.getIdToken(true);
        setFirebaseIdToken(token);
        setOtpSent(true);
        setOtpStatus('verified');
        setOtpMessage('Email verified and ready for registration.');
        return;
      }

      await sendEmailVerification(fbUser);
      setOtpSent(true);
      setOtpStatus('sent');
      setOtpCooldown(60);
      setOtpMessage(
        `Verification link sent to ${cleanEmail}. Open your inbox (and spam folder) and click the link—this page will update automatically.`
      );
    } catch (err: any) {
      const code = String(err?.code || '');
      const failMsg = formatFirebaseAuthError(err);
      setOtpSendError(failMsg);
      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        setOtpStatus('pending_existing');
      } else {
        setOtpStatus('failed');
      }
      setError(failMsg);
    } finally {
      setOtpSending(false);
    }
  };

  const handleCheckVerification = async () => {
    setError(null);
    setOtpSendError(null);
    const cleanEmail = adminEmail.trim().toLowerCase();
    if (!cleanEmail) {
      setError('Enter your administrator email address first.');
      return;
    }

    setOtpVerifying(true);
    try {
      let token = await syncFirebaseVerification(cleanEmail, true);
      if (!token && adminPassword.length >= 6) {
        try {
          const cred = await signInWithEmailAndPassword(auth, cleanEmail, adminPassword);
          await cred.user.reload();
          if (cred.user.emailVerified) {
            token = await cred.user.getIdToken(true);
            setFirebaseIdToken(token);
            setOtpSent(true);
            setOtpStatus('verified');
            setOtpMessage('Email verified and ready for registration.');
          }
        } catch {
          // ignore if user hasn't started email verification yet
        }
      }
      if (!token) {
        setError(
          'Your email is not verified yet. Open the verification email in your inbox (or spam folder), click the link, then tap "I Have Verified My Email".'
        );
      }
    } finally {
      setOtpVerifying(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (isPlaceholderAddress(companyAddress)) {
      setError('Please enter your complete Headquarters Address (street, area, and city).');
      return;
    }

    if (referralCode.trim() && referralCheckState.status === 'invalid') {
      setError(referralCheckState.message || 'The referral code entered is invalid or not yet approved.');
      return;
    }

    if (!acceptedTerms || !acceptedPrivacy) {
      setError(
        'You must explicitly review and accept both the Terms of Service and Privacy Policy before completing registration.'
      );
      return;
    }

    if (adminPassword !== adminPasswordConfirm) {
      setError('Password confirmation does not match.');
      return;
    }

    if (adminPassword.length < 6) {
      setError('Password must be at least 6 characters long.');
      return;
    }

    // Re-check live Firebase verification state before submitting
    const cleanEmail = adminEmail.trim().toLowerCase();
    let activeToken = firebaseIdToken;
    if (!activeToken) {
      activeToken = await syncFirebaseVerification(cleanEmail, true);
    } else if (auth.currentUser && (auth.currentUser.email || '').toLowerCase() === cleanEmail) {
      try {
        activeToken = await auth.currentUser.getIdToken(true);
        setFirebaseIdToken(activeToken);
      } catch {
        // keep current token if refresh skipped
      }
    }

    if (!activeToken) {
      if (!otpSent) {
        await handleSendVerificationEmail();
      } else {
        setError('Please click the verification link sent to your email before completing registration.');
      }
      return;
    }

    setLoading(true);

    try {
      const result = await registerCompany({
        companyName: companyName.trim(),
        customCompanyCode: customCompanyCode.trim().toUpperCase(),
        companyCode: (customCompanyCode || suggestedCode || '').trim().toUpperCase(),
        companyAddress: companyAddress.trim(),
        companyState,
        contactPhone: contactPhone.trim(),
        adminFullName: adminFullName.trim(),
        adminEmail: cleanEmail,
        firebaseIdToken: activeToken,
        referralCode: referralCode.trim().toUpperCase() || undefined,
        adminPassword,
        adminPasswordConfirm,
        acceptedTerms,
        acceptedPrivacy,
      });

      if (!result.success) {
        const rawMsg = result.error || 'Registration failed';
        if (/email verification|firebase|not been verified/i.test(rawMsg)) {
          setFirebaseIdToken(null);
          setOtpStatus(otpSent ? 'sent' : 'idle');
        }
        setError(
          sanitizeAuthErrorMessage(
            rawMsg,
            'Registration could not be completed right now. Please check your connection and try again.'
          )
        );
      } else {
        sessionStorage.removeItem(REG_DRAFT_STORAGE_KEY);
        sessionStorage.removeItem(REG_REF_STORAGE_KEY);
        if (window.history?.replaceState) {
          window.history.replaceState({}, '', '/');
        }
        try {
          await signOut(auth);
        } catch {
          // ignore sign-out error
        }
      }
    } catch (err: any) {
      setError(
        sanitizeAuthErrorMessage(
          err?.message,
          'Network error—please check your connection and try again.'
        )
      );
    } finally {
      setLoading(false);
    }
  };

  const handleSendRecoveryVerification = async () => {
    setError(null);
    setSuccessMsg(null);
    const cleanEmail = recoverEmail.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Enter your registered STOQWISE email address first.');
      return;
    }

    setRecoverSending(true);
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      setRecoverResetSent(true);
      setSuccessMsg(
        `Recovery instructions sent to ${cleanEmail}. Check your inbox (and spam folder), complete the password reset link, then enter that new password below to update your STOQWISE login.`
      );
    } catch (err: any) {
      if (err?.code === 'auth/user-not-found') {
        if (!recoverNewPassword || recoverNewPassword.length < 6) {
          setError('Enter your desired new password (min 6 characters) below, then click Send Verification Link again.');
        } else {
          try {
            const cred = await createUserWithEmailAndPassword(auth, cleanEmail, recoverNewPassword);
            await sendEmailVerification(cred.user);
            setRecoverResetSent(true);
            setSuccessMsg(
              `Verification link sent to ${cleanEmail}. Click the link in your email, then click Verify & Reset Password below.`
            );
          } catch (createErr: any) {
            setError(formatFirebaseAuthError(createErr));
          }
        }
      } else {
        setError(formatFirebaseAuthError(err));
      }
    } finally {
      setRecoverSending(false);
    }
  };

  const handleRecoverSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    const cleanEmail = recoverEmail.trim().toLowerCase();
    if (!cleanEmail || recoverNewPassword.length < 6) {
      setError('Enter your registered email and a new password of at least 6 characters.');
      return;
    }

    setLoading(true);
    try {
      let idToken: string | null = null;

      if (auth.currentUser && (auth.currentUser.email || '').toLowerCase() === cleanEmail) {
        await auth.currentUser.reload();
        if (auth.currentUser.emailVerified) {
          idToken = await auth.currentUser.getIdToken(true);
        }
      }

      if (!idToken) {
        try {
          const cred = await signInWithEmailAndPassword(auth, cleanEmail, recoverNewPassword);
          await cred.user.reload();
          if (cred.user.emailVerified) {
            idToken = await cred.user.getIdToken(true);
          } else {
            await sendEmailVerification(cred.user);
            setError('Your email still needs verification. Click the verification link sent to your inbox, then try again.');
            return;
          }
        } catch {
          setError(
            'First click "Send Recovery Email", complete the link sent to your inbox, and enter that verified password here to finalize.'
          );
          return;
        }
      }

      if (!idToken) {
        setError('Unable to verify email ownership. Please complete the recovery email link first.');
        return;
      }

      const result = await recoverPassword(cleanEmail, recoverNewPassword, idToken);
      if (result.success) {
        setSuccessMsg('Verified & synced! Password reset successfully. Please sign in with your new password.');
        setRecoverNewPassword('');
        setRecoverResetSent(false);
        setMode('login');
        await signOut(auth).catch(() => {});
      } else {
        setError(result.error || 'Password recovery failed');
      }
    } catch (err: any) {
      setError(err.message || 'Error recovering password');
    } finally {
      setLoading(false);
    }
  };

  const handleInstallStoqwiseApk = async () => {
    if (apkChecking) return;
    setApkChecking(true);
    setApkNotice(null);
    try {
      const res = await fetch(`/api/app-release/latest?t=${Date.now()}`, {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok || !data?.downloadUrl) {
        setApkNotice({
          tone: 'error',
          text:
            typeof data?.error === 'string' && data.error.trim()
              ? data.error.trim()
              : 'No valid STOQWISE Android APK release is currently available. Please try again later.',
        });
        return;
      }

      const safeHref = safeApiHref(String(data.downloadUrl));
      if (!safeHref) {
        setApkNotice({
          tone: 'error',
          text: 'The APK download link returned by the server is invalid.',
        });
        return;
      }

      const link = document.createElement('a');
      link.href = safeHref;
      link.download = String(data.fileName || 'Stoqwise.apk');
      link.rel = 'noopener';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      const sizeMb =
        typeof data.sizeBytes === 'number' && data.sizeBytes > 0
          ? ` (${(data.sizeBytes / (1024 * 1024)).toFixed(1)} MB)`
          : '';
      const tag = data.releaseTag ? ` ${data.releaseTag}` : '';
      setApkNotice({
        tone: 'success',
        text: `Downloading ${data.fileName || 'Stoqwise.apk'}${tag}${sizeMb}. Once downloaded, tap the file on your Android device to install.`,
      });
    } catch {
      setApkNotice({
        tone: 'error',
        text: 'Unable to check for the latest STOQWISE release. Please verify your internet connection and try again.',
      });
    } finally {
      setApkChecking(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#EEF4FF] bg-stoq-dots flex flex-col justify-between text-[#101C36]">
      {/* Refined Top Navigation Bar */}
      <header className="bg-white/95 backdrop-blur-md border-b border-[#DCE6FA] sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <img
              src="/assets/aistudio/1794745645915_b3e090ec.jpg"
              alt="STOQWISE Logo"
              className="w-9 h-9 rounded-xl object-cover bg-white border border-[#DCE6FA] shadow-sm shrink-0"
            />
            <div>
              <span className="font-bold text-lg tracking-tight text-[#101C36] block leading-none">
                STOQWISE
              </span>
              <span className="text-[10px] font-semibold tracking-wider uppercase text-[#2457D6]">
                Terminal Platform
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <PWAInstallButton label="Install App" />
            <button
              type="button"
              onClick={handleInstallStoqwiseApk}
              disabled={apkChecking}
              aria-label="Install STOQWISE Android application"
              className={`inline-flex items-center justify-center gap-2 px-3.5 sm:px-4 h-10 bg-gradient-to-r from-[#2457D6] to-[#1D46B8] text-white rounded-xl text-xs sm:text-sm font-bold shadow-sm shadow-[#2457D6]/25 transition-all whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2457D6] focus-visible:ring-offset-2 ${
                apkChecking
                  ? 'opacity-80 cursor-wait'
                  : 'hover:from-[#1D46B8] hover:to-[#17389A] cursor-pointer'
              }`}
            >
              {apkChecking ? (
                <>
                  <Loader2 className="w-4 h-4 text-[#FF922E] animate-spin shrink-0" />
                  <span>Checking…</span>
                </>
              ) : (
                <>
                  <Download className="w-4 h-4 text-[#FF922E] shrink-0" />
                  <span>Install STOQWISE</span>
                </>
              )}
            </button>
          </div>
        </div>
        {apkNotice && (
          <div className="border-t border-[#DCE6FA] bg-white">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2.5 flex items-center justify-between gap-3">
              <div
                role={apkNotice.tone === 'error' ? 'alert' : 'status'}
                className={`flex items-center gap-2 text-xs sm:text-sm font-medium ${
                  apkNotice.tone === 'error' ? 'text-rose-700' : 'text-emerald-700'
                }`}
              >
                {apkNotice.tone === 'error' ? (
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                )}
                <span>{apkNotice.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setApkNotice(null)}
                aria-label="Dismiss message"
                className="p-1 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Main Asymmetric Split Composition */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 flex items-center">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-stretch">
          {/* Left Architectural Navy Column (Concise Identity + Single Required H1 + Portal Trigger) */}
          <section
            aria-label="Introduction"
            className="lg:col-span-6 relative rounded-3xl bg-stoq-navy-mesh text-white p-7 sm:p-10 flex flex-col justify-between overflow-hidden shadow-xl shadow-[#101C36]/15"
          >
            {/* Subtle Geometric Curved Decoration */}
            <svg
              aria-hidden="true"
              className="absolute bottom-0 right-0 w-72 h-72 text-[#2457D6]/20 pointer-events-none"
              viewBox="0 0 280 280"
              fill="none"
            >
              <circle cx="240" cy="240" r="180" stroke="currentColor" strokeWidth="1.5" />
              <circle cx="240" cy="240" r="130" stroke="#FF922E" strokeOpacity="0.35" strokeWidth="1.5" strokeDasharray="6 6" />
              <circle cx="240" cy="240" r="80" fill="currentColor" fillOpacity="0.25" />
            </svg>

            <div className="relative z-10 space-y-5">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#9EC0FF] tracking-wide uppercase">
                <span className="w-2 h-2 rounded-full bg-[#FF922E]" />
                <span>Station &amp; Storekeeping Network</span>
              </div>

              <h1 className="text-2xl sm:text-4xl font-bold text-white tracking-tight leading-[1.15]">
                STOQWISE – Smart Parcel Management Software
              </h1>

              <p className="text-sm sm:text-base text-slate-300 max-w-lg leading-relaxed">
                {mode === 'login'
                  ? 'Sign in to access your terminal intake desk, storage custody register, and branch reports.'
                  : mode === 'register'
                  ? 'Register your transport company once with a permanent company code for your team and branches.'
                  : 'Reset your administrator or storekeeper password securely.'}
              </p>

              {/* Minimal Geometric Workflow Indicator */}
              <div className="pt-4 hidden sm:block">
                <div className="grid grid-cols-3 gap-3 max-w-md">
                  <div className="border-t-2 border-[#FF922E] pt-2.5">
                    <span className="text-[11px] font-mono text-[#FF922E] block">01</span>
                    <span className="text-xs font-semibold text-white">Pre-Register</span>
                  </div>
                  <div className="border-t-2 border-[#2457D6] pt-2.5">
                    <span className="text-[11px] font-mono text-[#9EC0FF] block">02</span>
                    <span className="text-xs font-semibold text-white">Bay Custody</span>
                  </div>
                  <div className="border-t-2 border-emerald-400 pt-2.5">
                    <span className="text-[11px] font-mono text-emerald-300 block">03</span>
                    <span className="text-xs font-semibold text-white">Verified Release</span>
                  </div>
                </div>
              </div>
            </div>

            {onOpenCustomerPortal && (
              <div className="relative z-10 mt-8 pt-6 border-t border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold text-white flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-[#FF922E]" />
                    <span>Sending a parcel today?</span>
                  </p>
                  <p className="text-xs text-slate-300 mt-0.5">
                    Enter your carrier&apos;s Company Code in the self-service portal.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenCustomerPortal}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white text-[#101C36] hover:bg-[#EEF4FF] text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-sm"
                >
                  <span>Open Portal</span>
                  <ArrowRight className="w-3.5 h-3.5 text-[#2457D6]" />
                </button>
              </div>
            )}
          </section>

          {/* Right Elevated Sign In / Registration Form Surface */}
          <div className="lg:col-span-6 flex items-center justify-center">
            <div className="w-full max-w-lg bg-white rounded-3xl shadow-xl shadow-[#101C36]/8 border border-[#DCE6FA] overflow-hidden">
              {/* Soft Blue Top Mode Bar */}
              <div className="bg-[#EEF4FF] px-6 sm:px-8 pt-6 pb-5 border-b border-[#DCE6FA]">
                <div className="grid grid-cols-2 gap-1.5 p-1 bg-white/80 border border-[#C5D6F5] rounded-2xl">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      setError(null);
                      if (window.history?.replaceState) {
                        window.history.replaceState({}, '', '/');
                      }
                    }}
                    className={`min-h-[42px] py-2 px-3 rounded-xl text-sm font-semibold transition-all cursor-pointer ${
                      mode === 'login'
                        ? 'bg-[#101C36] text-white shadow-sm'
                        : 'text-slate-600 hover:text-[#101C36]'
                    }`}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('register');
                      setError(null);
                    }}
                    className={`min-h-[42px] py-2 px-3 rounded-xl text-sm font-semibold transition-all cursor-pointer ${
                      mode === 'register'
                        ? 'bg-[#101C36] text-white shadow-sm'
                        : 'text-slate-600 hover:text-[#101C36]'
                    }`}
                  >
                    Register Company
                  </button>
                </div>
              </div>

              <div className="p-6 sm:p-8">
                {error && (
                  <div className="mb-5 bg-rose-50 border border-rose-200 text-rose-800 px-4 py-3 rounded-xl text-xs font-medium flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                    <span>{error}</span>
                  </div>
                )}

                {successMsg && (
                  <div className="mb-5 bg-emerald-50 border border-emerald-200 text-emerald-900 px-4 py-3 rounded-xl text-xs font-medium flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                    <span>{successMsg}</span>
                  </div>
                )}

                {/* 1. LOGIN MODE */}
                {mode === 'login' && (
                  <form onSubmit={handleLoginSubmit} className="space-y-4">
                    <div>
                      <label htmlFor="login-email" className="block text-xs font-semibold text-[#101C36] mb-1.5">
                        Email Address *
                      </label>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-[#2457D6] absolute left-3.5 top-3.5 pointer-events-none" />
                        <input
                          id="login-email"
                          type="email"
                          required
                          value={loginEmail}
                          onChange={(e) => setLoginEmail(e.target.value)}
                          placeholder="name@company.ng"
                          className={ICON_INPUT_CLASS}
                        />
                      </div>
                    </div>

                    <div>
                      <div className="flex justify-between items-center mb-1.5">
                        <label htmlFor="login-password" className="text-xs font-semibold text-[#101C36]">
                          Password *
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            setMode('recover');
                            setError(null);
                          }}
                          className="text-xs font-semibold text-[#2457D6] hover:text-[#1D46B8] hover:underline cursor-pointer"
                        >
                          Forgot password?
                        </button>
                      </div>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-[#2457D6] absolute left-3.5 top-3.5 pointer-events-none" />
                        <input
                          id="login-password"
                          type="password"
                          required
                          value={loginPassword}
                          onChange={(e) => setLoginPassword(e.target.value)}
                          placeholder="Enter your password"
                          className={ICON_INPUT_CLASS}
                        />
                      </div>
                    </div>

                    <div className="pt-0.5">
                      <label className="inline-flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={rememberMe}
                          onChange={(e) => setRememberMe(e.target.checked)}
                          className="w-4 h-4 rounded text-[#2457D6] focus:ring-[#2457D6] border-slate-400 cursor-pointer"
                        />
                        <span className="font-medium">Remember my email on this device</span>
                      </label>
                    </div>

                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full min-h-[48px] py-3 px-5 bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#1D46B8] hover:to-[#16389A] text-white font-semibold rounded-xl shadow-md shadow-[#2457D6]/20 transition-all disabled:opacity-60 text-sm flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <span>{loading ? 'Signing in...' : 'Sign In to Workspace'}</span>
                      <ArrowRight className="w-4 h-4 text-[#FF922E]" />
                    </button>

                    {onOpenCustomerPortal && (
                      <div className="pt-4 border-t border-[#DCE6FA]">
                        <button
                          type="button"
                          onClick={onOpenCustomerPortal}
                          className="w-full min-h-[44px] py-2.5 px-4 bg-[#EEF4FF] hover:bg-[#DCE6FA] text-[#101C36] font-semibold rounded-xl text-xs sm:text-sm flex items-center justify-center gap-2 border border-[#C5D6F5] transition-colors cursor-pointer"
                        >
                          <Package className="w-4 h-4 text-[#2457D6]" />
                          <span>Customer Self-Service Waybill</span>
                        </button>
                      </div>
                    )}
                  </form>
                )}

                {/* 2. REGISTER COMPANY MODE */}
                {mode === 'register' && (
                  <form onSubmit={handleRegisterSubmit} className="space-y-4">
                    <div>
                      <label htmlFor="reg-company-name" className="block text-xs font-semibold text-[#101C36] mb-1.5">
                        Company Name *
                      </label>
                      <div className="relative">
                        <Building2 className="w-4 h-4 text-[#2457D6] absolute left-3.5 top-3.5 pointer-events-none" />
                        <input
                          id="reg-company-name"
                          type="text"
                          required
                          value={companyName}
                          onChange={(e) => setCompanyName(e.target.value)}
                          placeholder="e.g. Horizon Transport Logistics Ltd"
                          className={ICON_INPUT_CLASS}
                        />
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label htmlFor="reg-company-code" className="block text-xs font-semibold text-[#101C36]">
                          Unique Company Code *
                        </label>
                        <span className="text-[11px] font-semibold text-[#2457D6]">Permanent ID</span>
                      </div>
                      <input
                        id="reg-company-code"
                        type="text"
                        value={customCompanyCode || suggestedCode}
                        onChange={(e) => setCustomCompanyCode(e.target.value.toUpperCase())}
                        placeholder="e.g. HTL-NG"
                        className={`${INPUT_CLASS} font-mono font-bold text-[#101C36] uppercase tracking-wider`}
                      />
                      <p className="text-[11px] text-slate-500 mt-1">
                        Customers enter this code to pre-register waybills directly to your company.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="relative">
                        <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                          Hub State *
                        </label>
                        <button
                          type="button"
                          onClick={() => setStateDropdownOpen((prev) => !prev)}
                          className="w-full min-h-[44px] px-3.5 py-2.5 bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm flex items-center justify-between text-left text-[#101C36] font-medium hover:bg-white focus:outline-none focus:ring-3 focus:ring-[#2457D6]/15 focus:border-[#2457D6] cursor-pointer transition-all"
                        >
                          <span>{companyState || 'Select State'}</span>
                          <ChevronDown className="w-4 h-4 text-[#2457D6] shrink-0" />
                        </button>

                        {stateDropdownOpen && (
                          <div className="absolute z-30 mt-1.5 w-full bg-white border border-[#C5D6F5] rounded-xl shadow-xl max-h-60 overflow-hidden flex flex-col">
                            <div className="p-2 border-b border-[#DCE6FA] bg-[#EEF4FF]">
                              <div className="relative">
                                <Search className="w-3.5 h-3.5 text-[#2457D6] absolute left-2.5 top-2.5 pointer-events-none" />
                                <input
                                  type="text"
                                  autoFocus
                                  value={stateSearchQuery}
                                  onChange={(e) => setStateSearchQuery(e.target.value)}
                                  placeholder="Search state..."
                                  className="w-full pl-8 pr-2 py-1.5 text-xs bg-white border border-[#C5D6F5] rounded-lg text-[#101C36] placeholder:text-slate-500 focus:outline-none focus:border-[#2457D6]"
                                />
                              </div>
                            </div>
                            <div className="overflow-y-auto max-h-44 divide-y divide-slate-100">
                              {NIGERIAN_STATES.filter((st) =>
                                st.toLowerCase().includes(stateSearchQuery.toLowerCase())
                              ).map((st) => (
                                <button
                                  key={st}
                                  type="button"
                                  onClick={() => {
                                    setCompanyState(st);
                                    setStateDropdownOpen(false);
                                    setStateSearchQuery('');
                                  }}
                                  className={`w-full text-left px-3 py-2 text-xs hover:bg-[#EEF4FF] transition-colors flex items-center justify-between cursor-pointer ${
                                    companyState === st
                                      ? 'bg-[#EEF4FF] font-semibold text-[#2457D6]'
                                      : 'text-slate-800'
                                  }`}
                                >
                                  <span>{st}</span>
                                  {companyState === st && (
                                    <CheckCircle2 className="w-3.5 h-3.5 text-[#2457D6]" />
                                  )}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>

                      <div>
                        <label htmlFor="reg-phone" className="block text-xs font-semibold text-[#101C36] mb-1.5">
                          Contact Phone
                        </label>
                        <input
                          id="reg-phone"
                          type="tel"
                          value={contactPhone}
                          onChange={(e) => setContactPhone(e.target.value)}
                          placeholder="+234 800 000 0000"
                          className={INPUT_CLASS}
                        />
                      </div>
                    </div>

                    <div>
                      <label htmlFor="reg-address" className="block text-xs font-semibold text-[#101C36] mb-1.5">
                        Headquarters Address *
                      </label>
                      <input
                        id="reg-address"
                        type="text"
                        required
                        value={companyAddress}
                        onChange={(e) => setCompanyAddress(e.target.value)}
                        placeholder="e.g. 24 Ikorodu Road, Yaba, Lagos"
                        className={INPUT_CLASS}
                      />
                    </div>

                    <div className="pt-4 border-t border-[#DCE6FA] space-y-3">
                      <p className="text-xs font-bold uppercase tracking-wider text-[#2457D6]">
                        Administrator Account
                      </p>

                      <div>
                        <label htmlFor="reg-admin-name" className="block text-xs font-semibold text-[#101C36] mb-1">
                          Administrator Full Name *
                        </label>
                        <input
                          id="reg-admin-name"
                          type="text"
                          required
                          value={adminFullName}
                          onChange={(e) => setAdminFullName(e.target.value)}
                          placeholder="e.g. Emeka Obi"
                          className={INPUT_CLASS}
                        />
                      </div>

                      <div>
                        <label htmlFor="reg-admin-email" className="block text-xs font-semibold text-[#101C36] mb-1">
                          Email Address *
                        </label>
                        <input
                          id="reg-admin-email"
                          type="email"
                          required
                          value={adminEmail}
                          onChange={(e) => {
                            setAdminEmail(e.target.value);
                            setFirebaseIdToken(null);
                            setOtpSent(false);
                            setOtpStatus('idle');
                            setOtpMessage(null);
                            setOtpSendError(null);
                          }}
                          placeholder="admin@company.ng"
                          className={INPUT_CLASS}
                        />
                      </div>

                      <div>
                        <label htmlFor="reg-referral-code" className="block text-xs font-semibold text-[#101C36] mb-1">
                          Referral Code (Optional)
                        </label>
                        <input
                          id="reg-referral-code"
                          type="text"
                          value={referralCode}
                          onChange={(e) => setReferralCode(e.target.value.toUpperCase())}
                          placeholder="Leave blank if not invited by a referrer"
                          className={`${INPUT_CLASS} font-mono uppercase`}
                        />
                        {referralCheckState.status === 'checking' && (
                          <p className="text-[11px] text-[#2457D6] mt-1 font-medium">
                            Verifying referral code...
                          </p>
                        )}
                        {referralCheckState.status === 'valid' && (
                          <p className="text-[11px] text-emerald-700 mt-1 font-semibold flex items-center gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span>{referralCheckState.message}</span>
                          </p>
                        )}
                        {referralCheckState.status === 'invalid' && (
                          <p className="text-[11px] text-rose-700 mt-1 font-semibold flex items-center gap-1">
                            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                            <span>{referralCheckState.message}</span>
                          </p>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label htmlFor="reg-password" className="block text-xs font-semibold text-[#101C36] mb-1">
                            Password *
                          </label>
                          <input
                            ref={passwordInputRef}
                            id="reg-password"
                            type="password"
                            required
                            value={adminPassword}
                            onChange={(e) => {
                              setAdminPassword(e.target.value);
                              if (otpStatus === 'pending_existing') {
                                setOtpSendError(null);
                              }
                            }}
                            placeholder="Min 6 characters"
                            className={INPUT_CLASS}
                          />
                        </div>
                        <div>
                          <label htmlFor="reg-password-confirm" className="block text-xs font-semibold text-[#101C36] mb-1">
                            Confirm Password *
                          </label>
                          <input
                            id="reg-password-confirm"
                            type="password"
                            required
                            value={adminPasswordConfirm}
                            onChange={(e) => setAdminPasswordConfirm(e.target.value)}
                            placeholder="Re-enter password"
                            className={INPUT_CLASS}
                          />
                        </div>
                      </div>

                      {/* Email Verification Trigger (placed after Password fields for natural top-to-bottom flow) */}
                      <div className="space-y-2.5 pt-1">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[#101C36]">
                            Email Verification *
                          </span>
                          <button
                            type="button"
                            onClick={handleSendVerificationEmail}
                            disabled={otpSending || otpCooldown > 0 || !adminEmail.trim() || !!firebaseIdToken}
                            className="px-4 py-2 min-h-[44px] bg-[#101C36] hover:bg-[#1B2F5A] disabled:bg-slate-200 disabled:text-slate-500 text-white text-xs font-bold rounded-xl whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed flex items-center justify-center gap-1.5"
                          >
                            {firebaseIdToken ? (
                              <>
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                                <span>Verified</span>
                              </>
                            ) : otpSending ? (
                              <span>Sending...</span>
                            ) : otpCooldown > 0 ? (
                              <span>Resend ({otpCooldown}s)</span>
                            ) : otpSent || otpStatus === 'pending_existing' ? (
                              <>
                                <RefreshCw className="w-3.5 h-3.5" />
                                <span>Resend Link</span>
                              </>
                            ) : (
                              <span>Send Verification Link</span>
                            )}
                          </button>
                        </div>

                        {otpStatus === 'sending' && (
                          <div className="p-2.5 rounded-xl bg-[#EEF4FF] border border-[#C5D6F5] text-xs font-medium text-[#2457D6]">
                            Sending verification link to {adminEmail.trim().toLowerCase()}...
                          </div>
                        )}

                        {otpStatus === 'pending_existing' && otpSendError && (
                          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs space-y-2">
                            <div className="flex items-start gap-2">
                              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                              <span>{otpSendError}</span>
                            </div>
                            <button
                              type="button"
                              onClick={handleSendPendingResetLink}
                              disabled={otpSending || otpCooldown > 0}
                              className="px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-900 font-semibold text-[11px] hover:bg-amber-100 disabled:opacity-60 whitespace-nowrap cursor-pointer"
                            >
                              {otpSending ? 'Sending...' : 'Send fresh reset link instead'}
                            </button>
                          </div>
                        )}

                        {otpStatus === 'failed' && otpSendError && (
                          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start justify-between gap-2.5">
                            <div className="flex items-start gap-2">
                              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                              <span>{otpSendError}</span>
                            </div>
                            {otpCooldown <= 0 && !otpSending && (
                              <button
                                type="button"
                                onClick={handleSendVerificationEmail}
                                className="px-2.5 py-1 rounded-lg bg-white border border-rose-300 text-rose-700 font-bold text-[11px] hover:bg-rose-100 whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                Try Again
                              </button>
                            )}
                          </div>
                        )}

                        {otpSent && !firebaseIdToken && (
                          <div className="space-y-2 pt-1">
                            {otpMessage && (
                              <div className="p-2.5 rounded-xl bg-[#EEF4FF] border border-[#C5D6F5] text-xs font-medium text-[#101C36]">
                                {otpMessage}
                              </div>
                            )}
                            <div className="flex flex-col sm:flex-row gap-2">
                              <button
                                type="button"
                                onClick={handleCheckVerification}
                                disabled={otpVerifying}
                                className="flex-1 px-4 py-2 min-h-[44px] bg-[#2457D6] hover:bg-[#1D46B8] disabled:bg-slate-200 disabled:text-slate-500 text-white text-xs font-bold rounded-xl whitespace-nowrap cursor-pointer flex items-center justify-center gap-2"
                              >
                                <CheckCircle2 className="w-4 h-4" />
                                <span>{otpVerifying ? 'Checking Verification...' : 'I Have Verified My Email'}</span>
                              </button>
                            </div>
                          </div>
                        )}

                        {firebaseIdToken && (
                          <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center gap-2">
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                            <span>Email verified and ready for registration.</span>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Mandatory Explicit Policy Checkboxes */}
                    <div className="pt-4 border-t border-[#DCE6FA] space-y-2.5">
                      <span className="text-xs font-semibold text-[#101C36] block">
                        Legal Agreements *
                      </span>

                      <label className="flex items-start gap-2.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={acceptedTerms}
                          onChange={(e) => setAcceptedTerms(e.target.checked)}
                          className="w-4 h-4 mt-0.5 rounded text-[#2457D6] focus:ring-[#2457D6] border-slate-400 cursor-pointer shrink-0"
                        />
                        <span className="text-xs text-slate-700 leading-normal">
                          I agree to the{' '}
                          {onNavigateToPolicy ? (
                            <button
                              type="button"
                              onClick={() => onNavigateToPolicy('terms', true)}
                              className="font-semibold text-[#2457D6] hover:underline cursor-pointer"
                            >
                              Terms of Service (v{CURRENT_POLICY_VERSIONS.terms_of_service})
                            </button>
                          ) : (
                            <a
                              href="/terms"
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-semibold text-[#2457D6] hover:underline"
                            >
                              Terms of Service (v{CURRENT_POLICY_VERSIONS.terms_of_service})
                            </a>
                          )}
                          .
                        </span>
                      </label>

                      <label className="flex items-start gap-2.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={acceptedPrivacy}
                          onChange={(e) => setAcceptedPrivacy(e.target.checked)}
                          className="w-4 h-4 mt-0.5 rounded text-[#2457D6] focus:ring-[#2457D6] border-slate-400 cursor-pointer shrink-0"
                        />
                        <span className="text-xs text-slate-700 leading-normal">
                          I agree to the{' '}
                          {onNavigateToPolicy ? (
                            <button
                              type="button"
                              onClick={() => onNavigateToPolicy('privacy', true)}
                              className="font-semibold text-[#2457D6] hover:underline cursor-pointer"
                            >
                              Privacy Policy (v{CURRENT_POLICY_VERSIONS.privacy_policy})
                            </button>
                          ) : (
                            <a
                              href="/privacy"
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-semibold text-[#2457D6] hover:underline"
                            >
                              Privacy Policy (v{CURRENT_POLICY_VERSIONS.privacy_policy})
                            </a>
                          )}
                          .
                        </span>
                      </label>
                    </div>

                    <button
                      type="submit"
                      disabled={loading || !acceptedTerms || !acceptedPrivacy || !firebaseIdToken}
                      className="w-full min-h-[48px] py-3 px-5 bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#1D46B8] hover:to-[#16389A] disabled:from-slate-200 disabled:to-slate-200 disabled:text-slate-500 text-white font-semibold rounded-xl shadow-md shadow-[#2457D6]/20 disabled:shadow-none transition-all text-sm cursor-pointer disabled:cursor-not-allowed"
                    >
                      {loading ? 'Creating Company...' : `Start ${defaultTrialDays}-Day Free Trial & Register`}
                    </button>
                  </form>
                )}

                {/* 3. PASSWORD RECOVERY MODE */}
                {mode === 'recover' && (
                  <form onSubmit={handleRecoverSubmit} className="space-y-4">
                    <div className="p-3.5 rounded-2xl bg-[#EEF4FF] border border-[#C5D6F5] text-xs text-[#101C36] space-y-1">
                      <p className="font-bold">Two-Step Email-Verified Password Reset</p>
                      <p className="text-slate-600">
                        1. Enter your registered email and click <strong>Send Recovery Email</strong>.<br />
                        2. Complete the link in your inbox, enter that password below, and click <strong>Verify &amp; Reset Password</strong>.
                      </p>
                    </div>

                    <div>
                      <label htmlFor="recover-email" className="block text-xs font-semibold text-[#101C36] mb-1.5">
                        Registered Email Address *
                      </label>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          id="recover-email"
                          type="email"
                          required
                          value={recoverEmail}
                          onChange={(e) => {
                            setRecoverEmail(e.target.value);
                            setRecoverResetSent(false);
                          }}
                          placeholder="name@company.ng"
                          className={`${INPUT_CLASS} flex-1`}
                        />
                        <button
                          type="button"
                          onClick={handleSendRecoveryVerification}
                          disabled={recoverSending || !recoverEmail.trim()}
                          className="px-4 py-2 min-h-[44px] bg-[#101C36] hover:bg-[#1B2F5A] disabled:bg-slate-200 disabled:text-slate-500 text-white text-xs font-bold rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          {recoverSending ? 'Sending...' : recoverResetSent ? 'Resend Link' : 'Send Recovery Email'}
                        </button>
                      </div>
                    </div>

                    <div>
                      <label htmlFor="recover-password" className="block text-xs font-semibold text-[#101C36] mb-1.5">
                        New Verified Password *
                      </label>
                      <input
                        id="recover-password"
                        type="password"
                        required
                        minLength={6}
                        value={recoverNewPassword}
                        onChange={(e) => setRecoverNewPassword(e.target.value)}
                        placeholder="Min 6 characters"
                        className={INPUT_CLASS}
                      />
                    </div>

                    <div className="flex gap-3 pt-2">
                      <button
                        type="button"
                        onClick={() => {
                          setMode('login');
                          setError(null);
                          setSuccessMsg(null);
                        }}
                        className="flex-1 min-h-[44px] py-2.5 px-4 bg-[#EEF4FF] hover:bg-[#DCE6FA] border border-[#C5D6F5] text-[#101C36] font-semibold rounded-xl text-xs sm:text-sm cursor-pointer transition-colors"
                      >
                        Back to Sign In
                      </button>
                      <button
                        type="submit"
                        disabled={loading}
                        className="flex-1 min-h-[44px] py-2.5 px-4 bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#1D46B8] hover:to-[#16389A] text-white font-semibold rounded-xl text-xs sm:text-sm disabled:opacity-60 cursor-pointer transition-all shadow-sm"
                      >
                        {loading ? 'Verifying...' : 'Verify & Reset Password'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          </div>
        </div>
      </main>

      <Footer className="mt-8 w-full" />
      <OfflineIndicator />
    </div>
  );
};
