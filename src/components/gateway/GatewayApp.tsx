import React, { useCallback, useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
  User as FirebaseUser,
} from 'firebase/auth';
import {
  ArrowRight,
  CheckCircle2,
  Download,
  KeyRound,
  LogOut,
  Menu,
  QrCode,
  ShieldCheck,
  Smartphone,
  Webhook,
  X,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import { OfflineIndicator, PWAInstallButton } from '../../hooks/usePWAInstall';
import type { GwUserAccount } from '../../types';
import { GatewayDocsView } from './GatewayDocsView';
import { GatewayDownloadView } from './GatewayDownloadView';
import { GatewayDashboardView } from './GatewayDashboardView';
import { GatewayAdminConsole } from './GatewayAdminConsole';

type GatewayRoute =
  | 'home'
  | 'docs'
  | 'download'
  | 'login'
  | 'register'
  | 'reset'
  | 'dashboard'
  | 'admin';

function parseGatewayRoute(pathname: string): GatewayRoute {
  const clean = pathname.toLowerCase().replace(/\/+$/, '');
  if (clean === '/gateway/docs') return 'docs';
  if (clean === '/gateway/download') return 'download';
  if (clean === '/gateway/login') return 'login';
  if (clean === '/gateway/register') return 'register';
  if (clean === '/gateway/reset-password') return 'reset';
  if (clean === '/gateway/dashboard') return 'dashboard';
  if (clean === '/gateway/admin') return 'admin';
  return 'home';
}

const INPUT_CLASS =
  'w-full px-3.5 py-2.5 min-h-[44px] bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-[#0D9488] focus:outline-none focus:ring-2 focus:ring-[#0D9488]/20';

export const GatewayApp: React.FC = () => {
  const [route, setRoute] = useState<GatewayRoute>(() =>
    typeof window !== 'undefined' ? parseGatewayRoute(window.location.pathname) : 'home'
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [fbUser, setFbUser] = useState<FirebaseUser | null>(null);
  const [gwAccount, setGwAccount] = useState<GwUserAccount | null>(null);
  const [authReady, setAuthReady] = useState(false);

  // Auth form fields
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authInfo, setAuthInfo] = useState<string | null>(null);

  // Gateway Standalone Admin Token (if navigating to /gateway/admin directly)
  const [adminToken, setAdminToken] = useState<string>(() =>
    typeof window !== 'undefined' ? sessionStorage.getItem('stoqwise_admin_token') || '' : ''
  );

  const navigate = useCallback((next: GatewayRoute, anchor?: string) => {
    const pathMap: Record<GatewayRoute, string> = {
      home: '/gateway',
      docs: '/gateway/docs',
      download: '/gateway/download',
      login: '/gateway/login',
      register: '/gateway/register',
      reset: '/gateway/reset-password',
      dashboard: '/gateway/dashboard',
      admin: '/gateway/admin',
    };
    const nextPath = pathMap[next];
    if (typeof window !== 'undefined' && window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    setRoute(next);
    setAuthError(null);
    setAuthInfo(null);
    setMobileMenuOpen(false);
    if (anchor) {
      setTimeout(() => {
        document.getElementById(anchor)?.scrollIntoView({ behavior: 'smooth' });
      }, 60);
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  useEffect(() => {
    const onPop = () => {
      setRoute(parseGatewayRoute(window.location.pathname));
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const seoMap: Partial<Record<GatewayRoute, { path: string; title: string; description: string }>> = {
      home: {
        path: '/gateway',
        title: 'STOQWISE SMS Gateway – Android SIM Messaging API',
        description:
          'Turn your Android phone into a reliable SMS gateway with REST APIs, webhooks, and live delivery tracking on STOQWISE.',
      },
      docs: {
        path: '/gateway/docs',
        title: 'SMS Gateway API Docs – STOQWISE',
        description:
          'Developer documentation for the STOQWISE SMS Gateway REST API, authentication keys, webhooks, and Android device pairing.',
      },
      download: {
        path: '/gateway/download',
        title: 'Download SMS Gateway APK – STOQWISE',
        description:
          'Download the official STOQWISE Android SMS Gateway app to connect your SIM card for automated parcel and alert messaging.',
      },
    };
    const meta = seoMap[route];
    if (!meta) return;
    const canonicalHref = `https://stoqwise.com.ng${meta.path}`;
    document.title = meta.title;
    const canonicalEl = document.querySelector('link[rel="canonical"]');
    if (canonicalEl) canonicalEl.setAttribute('href', canonicalHref);
    const ogUrlEl = document.querySelector('meta[property="og:url"]');
    if (ogUrlEl) ogUrlEl.setAttribute('content', canonicalHref);
    const descEl = document.querySelector('meta[name="description"]');
    if (descEl) descEl.setAttribute('content', meta.description);
  }, [route]);

  const syncAccountFromFirebase = useCallback(async (user: FirebaseUser, explicitName?: string) => {
    const idToken = await user.getIdToken(true);
    const res = await fetch('/api/gateway/auth/sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ fullName: explicitName || user.displayName || undefined }),
    });
    const json = await res.json();
    if (res.ok && json.account) {
      setGwAccount(json.account);
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFbUser(user);
      if (user) {
        try {
          await syncAccountFromFirebase(user);
        } catch (err) {
          console.error('Failed syncing gateway Firebase session:', err);
        }
      } else {
        setGwAccount(null);
      }
      setAuthReady(true);
    });
    return () => unsub();
  }, [syncAccountFromFirebase]);

  const getIdToken = useCallback(
    async (forceRefresh = false) => {
      if (!fbUser) throw new Error('Not signed in.');
      return fbUser.getIdToken(forceRefresh);
    },
    [fbUser]
  );

  const handleRefreshAccount = useCallback(async () => {
    if (!fbUser) return;
    await fbUser.reload();
    await syncAccountFromFirebase(fbUser);
  }, [fbUser, syncAccountFromFirebase]);

  const handleResendVerification = useCallback(async () => {
    if (!fbUser) return;
    await sendEmailVerification(fbUser);
  }, [fbUser]);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthInfo(null);
    if (password.length < 8) {
      setAuthError('Password must be at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setAuthError('Password confirmation does not match.');
      return;
    }
    setAuthBusy(true);
    try {
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      if (fullName.trim()) {
        await updateProfile(cred.user, { displayName: fullName.trim() });
      }
      await sendEmailVerification(cred.user);
      await syncAccountFromFirebase(cred.user, fullName.trim());
      navigate('dashboard');
    } catch (err: any) {
      setAuthError(err?.message || 'Unable to register account.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthInfo(null);
    setAuthBusy(true);
    try {
      const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
      await syncAccountFromFirebase(cred.user);
      navigate('dashboard');
    } catch (err: any) {
      setAuthError(err?.message || 'Invalid email or password.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthInfo(null);
    setAuthBusy(true);
    try {
      await sendPasswordResetEmail(auth, email.trim());
      setAuthInfo(`Password reset link sent to ${email.trim()}. Check your inbox.`);
    } catch (err: any) {
      setAuthError(err?.message || 'Could not send password reset email.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    await signOut(auth);
    setGwAccount(null);
    navigate('home');
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex flex-col">
      {/* Strict 3-Zone Top Bar */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-40">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => navigate('home')}
            className="flex items-center gap-2.5 text-base sm:text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <img
              src="/assets/aistudio/1794745645915_b3e090ec.jpg"
              alt="STOQWISE Logo"
              className="w-8 h-8 rounded-lg object-cover border border-slate-200 bg-white shrink-0"
            />
            <span>STOQWISE SMS Gateway</span>
          </button>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <button
              type="button"
              onClick={() => navigate('home', 'features')}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Features
            </button>
            <button
              type="button"
              onClick={() => navigate('home', 'how-it-works')}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              How It Works
            </button>
            <button
              type="button"
              onClick={() => navigate('docs')}
              className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                route === 'docs' ? 'text-[#2563EB] font-semibold' : 'hover:text-slate-900'
              }`}
            >
              Docs
            </button>
            <button
              type="button"
              onClick={() => navigate('download')}
              className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                route === 'download' ? 'text-[#2563EB] font-semibold' : 'hover:text-slate-900'
              }`}
            >
              Download
            </button>
            {gwAccount ? (
              <button
                type="button"
                onClick={handleLogout}
                className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => navigate('login')}
                className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  route === 'login' ? 'text-[#2563EB] font-semibold' : 'hover:text-slate-900'
                }`}
              >
                Login
              </button>
            )}
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            {gwAccount ? (
              <button
                type="button"
                onClick={() => navigate('dashboard')}
                className="px-4 py-2 rounded-lg bg-[#0D9488] hover:bg-[#0F766E] text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[40px]"
              >
                Dashboard
              </button>
            ) : (
              <button
                type="button"
                onClick={() => navigate('register')}
                className="px-4 py-2 rounded-lg bg-[#0D9488] hover:bg-[#0F766E] text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[40px]"
              >
                Get Started
              </button>
            )}
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="md:hidden p-2 rounded-lg border border-slate-200 text-slate-700 cursor-pointer"
              aria-label="Toggle Menu"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="md:hidden border-t border-slate-200 bg-white px-4 py-3 space-y-2 text-sm font-medium text-slate-700">
            <button type="button" onClick={() => navigate('home', 'features')} className="block w-full text-left py-2">
              Features
            </button>
            <button type="button" onClick={() => navigate('home', 'how-it-works')} className="block w-full text-left py-2">
              How It Works
            </button>
            <button type="button" onClick={() => navigate('docs')} className="block w-full text-left py-2">
              Docs
            </button>
            <button type="button" onClick={() => navigate('download')} className="block w-full text-left py-2">
              Download Android Gateway
            </button>
            {gwAccount ? (
              <button type="button" onClick={() => navigate('dashboard')} className="block w-full text-left py-2 text-[#0D9488] font-semibold">
                Dashboard
              </button>
            ) : (
              <button type="button" onClick={() => navigate('login')} className="block w-full text-left py-2">
                Login
              </button>
            )}
          </div>
        )}
      </header>

      <main className="flex-1">
        {/* HOME / LANDING */}
        {route === 'home' && (
          <div>
            {/* Hero Section */}
            <section className="bg-[#0B1220] text-white py-16 sm:py-24 px-4 sm:px-6">
              <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
                <div className="lg:col-span-7 space-y-6">
                  <p className="text-xs font-semibold text-teal-400">
                    Self-Owned Android SMS Infrastructure · Cloud Queue &amp; REST API
                  </p>
                  <h1 className="text-3xl sm:text-5xl font-bold tracking-tight leading-tight text-white">
                    Turn your Android phones into an API-controlled SMS gateway
                  </h1>
                  <p className="text-base sm:text-lg text-slate-300 leading-relaxed max-w-2xl">
                    Send automated parcel alerts and programmatic notifications through your own SIM cards. Connect in seconds via Chrome APK download, QR device pairing, and bearer API keys.
                  </p>
                  <div className="flex flex-wrap items-center gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() => navigate(gwAccount ? 'dashboard' : 'register')}
                      className="inline-flex items-center gap-2 px-6 py-3.5 rounded-lg bg-[#0D9488] hover:bg-[#0F766E] text-white text-sm font-semibold cursor-pointer whitespace-nowrap min-h-[46px]"
                    >
                      <span>{gwAccount ? 'Open Dashboard' : 'Get Started Free'}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate('download')}
                      className="inline-flex items-center gap-2 px-5 py-3.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-100 text-sm font-semibold cursor-pointer whitespace-nowrap min-h-[46px]"
                    >
                      <Download className="w-4 h-4 text-teal-400" />
                      <span>Download Android App</span>
                    </button>
                    <PWAInstallButton label="Install Web App" />
                  </div>
                </div>

                {/* Architecture Flow Visual Card */}
                <div className="lg:col-span-5 bg-slate-900/90 border border-slate-800 rounded-xl p-6 space-y-4">
                  <p className="text-xs font-semibold text-slate-400">End-to-End Message Pipeline</p>
                  <div className="space-y-3 text-sm">
                    {[
                      {
                        step: '01',
                        title: 'Your App or STOQWISE',
                        desc: 'POST /api/v1/messages with Idempotency-Key & Bearer key.',
                      },
                      {
                        step: '02',
                        title: 'STOQWISE Cloud SQL Queue',
                        desc: 'Atomic lease locking, retry backoff, and rate control.',
                      },
                      {
                        step: '03',
                        title: 'Your Paired Android Phone',
                        desc: 'Polls securely with WorkManager and transmits over local SIM.',
                      },
                      {
                        step: '04',
                        title: 'Signed Webhook & Status',
                        desc: 'Separates carrier handoff (Sent) from confirmed recipient delivery.',
                      },
                    ].map((node) => (
                      <div key={node.step} className="flex items-start gap-3 p-3 rounded-lg bg-slate-950/60 border border-slate-800">
                        <span className="font-mono text-xs font-bold text-teal-400 pt-0.5">{node.step}</span>
                        <div>
                          <p className="font-semibold text-white text-xs">{node.title}</p>
                          <p className="text-xs text-slate-400 mt-0.5">{node.desc}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </section>

            {/* Features Section */}
            <section id="features" className="max-w-6xl mx-auto px-4 sm:px-6 py-16 space-y-10">
              <div className="max-w-2xl space-y-2">
                <p className="text-xs font-semibold text-[#2563EB]">Platform Architecture</p>
                <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                  Built for transport fleets, storekeepers, and engineering teams
                </h2>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {[
                  {
                    icon: QrCode,
                    title: 'Single-Use QR Device Pairing',
                    desc: 'Pair any Android phone in 10 seconds with a 10-minute single-use cryptographic code—one account per bound device.',
                  },
                  {
                    icon: KeyRound,
                    title: 'SHA-256 Scoped API Keys',
                    desc: 'Generate, monitor, and instantly revoke bearer tokens per service with rate limits and daily quotas.',
                  },
                  {
                    icon: Smartphone,
                    title: 'Dual-SIM & Permission Checks',
                    desc: 'Select preferred SIM slots remotely and verify SEND_SMS permissions, battery exemption, and heartbeat telemetry.',
                  },
                  {
                    icon: ShieldCheck,
                    title: 'Atomic Queue & Idempotency',
                    desc: 'Row-level lease locking prevents duplicate SMS dispatches even under concurrent polling or network retries.',
                  },
                  {
                    icon: Webhook,
                    title: 'SSRF-Safe Signed Webhooks',
                    desc: 'HMAC-SHA256 webhook callbacks notify STOQWISE Parcel Management and external systems of every carrier state.',
                  },
                  {
                    icon: CheckCircle2,
                    title: 'Honest Delivery Reporting',
                    desc: 'Distinguishes carrier handoff acceptance from confirmed recipient delivery so operators never see misleading statuses.',
                  },
                ].map((f) => {
                  const Icon = f.icon;
                  return (
                    <div key={f.title} className="bg-white rounded-xl border border-slate-200 p-6 space-y-2.5">
                      <Icon className="w-5 h-5 text-[#0D9488]" />
                      <h3 className="text-base font-semibold text-slate-900">{f.title}</h3>
                      <p className="text-sm text-slate-600 leading-relaxed">{f.desc}</p>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* How It Works Section */}
            <section id="how-it-works" className="bg-white border-y border-slate-200 py-16 px-4 sm:px-6">
              <div className="max-w-6xl mx-auto space-y-8">
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-[#0D9488]">4-Step Setup</p>
                  <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">How It Works</h2>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
                  {[
                    {
                      num: '01. Create Account',
                      text: 'Register with Firebase email verification and open your Gateway dashboard.',
                    },
                    {
                      num: '02. Install Android App',
                      text: 'Download the signed APK directly from Chrome on your Android phone.',
                    },
                    {
                      num: '03. Scan QR Code',
                      text: 'Tap Add Device on the web dashboard and scan the QR code inside the app.',
                    },
                    {
                      num: '04. Connect & Send',
                      text: 'Paste your API key into your external logistics tools or webhook workflow.',
                    },
                  ].map((s) => (
                    <div key={s.num} className="p-5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                      <p className="text-sm font-semibold text-slate-900">{s.num}</p>
                      <p className="text-xs text-slate-600 leading-relaxed">{s.text}</p>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          </div>
        )}

        {route === 'docs' && <GatewayDocsView />}
        {route === 'download' && <GatewayDownloadView />}

        {/* AUTH: LOGIN / REGISTER / RESET PASSWORD */}
        {(route === 'login' || route === 'register' || route === 'reset') && (
          <div className="max-w-md mx-auto px-4 py-14">
            <div className="bg-white rounded-2xl border border-slate-200 p-7 space-y-5">
              <div className="space-y-1">
                <h1 className="text-2xl font-bold text-slate-900">
                  {route === 'register'
                    ? 'Create Gateway Account'
                    : route === 'reset'
                    ? 'Reset Gateway Password'
                    : 'Sign In to Gateway'}
                </h1>
                <p className="text-xs text-slate-500">
                  Secured by Firebase Authentication. Passwords are never duplicated in database storage.
                </p>
              </div>

              {authError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 font-medium">
                  {authError}
                </div>
              )}
              {authInfo && (
                <div className="p-3 rounded-lg bg-teal-50 border border-teal-200 text-xs text-teal-900 font-medium">
                  {authInfo}
                </div>
              )}

              {route === 'register' && (
                <form onSubmit={handleRegister} className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Full Name / Company</label>
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Adebayo Transport Logistics"
                      className={INPUT_CLASS}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Email Address</label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="dispatch@company.com"
                      className={INPUT_CLASS}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Password</label>
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Minimum 8 characters"
                      className={INPUT_CLASS}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Confirm Password</label>
                    <input
                      type="password"
                      required
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      className={INPUT_CLASS}
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={authBusy}
                    className="w-full py-3 rounded-lg bg-[#0D9488] hover:bg-[#0F766E] text-white text-sm font-semibold cursor-pointer"
                  >
                    {authBusy ? 'Creating Account...' : 'Create Account'}
                  </button>
                  <p className="text-xs text-center text-slate-600">
                    Already registered?{' '}
                    <button type="button" onClick={() => navigate('login')} className="text-[#2563EB] font-semibold cursor-pointer">
                      Sign In
                    </button>
                  </p>
                </form>
              )}

              {route === 'login' && (
                <form onSubmit={handleLogin} className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Email Address</label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className={INPUT_CLASS}
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs font-medium text-slate-600">Password</label>
                      <button
                        type="button"
                        onClick={() => navigate('reset')}
                        className="text-xs text-[#2563EB] font-medium cursor-pointer"
                      >
                        Forgot password?
                      </button>
                    </div>
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className={INPUT_CLASS}
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={authBusy}
                    className="w-full py-3 rounded-lg bg-[#0D9488] hover:bg-[#0F766E] text-white text-sm font-semibold cursor-pointer"
                  >
                    {authBusy ? 'Signing In...' : 'Sign In'}
                  </button>
                  <p className="text-xs text-center text-slate-600">
                    New to STOQWISE SMS Gateway?{' '}
                    <button type="button" onClick={() => navigate('register')} className="text-[#2563EB] font-semibold cursor-pointer">
                      Create Account
                    </button>
                  </p>
                </form>
              )}

              {route === 'reset' && (
                <form onSubmit={handleResetPassword} className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Account Email</label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className={INPUT_CLASS}
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={authBusy}
                    className="w-full py-3 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-semibold cursor-pointer"
                  >
                    {authBusy ? 'Sending Email...' : 'Send Password Reset Email'}
                  </button>
                  <p className="text-xs text-center text-slate-600">
                    <button type="button" onClick={() => navigate('login')} className="text-[#2563EB] font-semibold cursor-pointer">
                      Back to Login
                    </button>
                  </p>
                </form>
              )}
            </div>
          </div>
        )}

        {/* DASHBOARD */}
        {route === 'dashboard' && (
          <>
            {!authReady ? (
              <div className="max-w-5xl mx-auto px-4 py-16 text-center text-sm text-slate-500">
                Loading Gateway session...
              </div>
            ) : !gwAccount ? (
              <div className="max-w-md mx-auto px-4 py-16 text-center space-y-4">
                <p className="text-base font-semibold text-slate-900">Sign in required</p>
                <p className="text-sm text-slate-600">Log in with your Firebase Gateway account to manage devices and API keys.</p>
                <button
                  type="button"
                  onClick={() => navigate('login')}
                  className="px-5 py-2.5 rounded-lg bg-[#0D9488] text-white text-xs font-semibold cursor-pointer"
                >
                  Go to Login
                </button>
              </div>
            ) : (
              <GatewayDashboardView
                account={gwAccount}
                getIdToken={getIdToken}
                onRefreshAccount={handleRefreshAccount}
                onResendVerification={handleResendVerification}
              />
            )}
          </>
        )}

        {/* ADMIN CONSOLE ROUTE */}
        {route === 'admin' && (
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 space-y-6">
            {adminToken ? (
              <GatewayAdminConsole adminToken={adminToken} />
            ) : (
              <div className="max-w-md mx-auto bg-white rounded-xl border border-slate-200 p-6 space-y-4">
                <h2 className="text-base font-bold text-slate-900">Platform Owner Admin Session Required</h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Sign in via the main STOQWISE Admin Console at <code className="font-mono">/admin</code>, or paste an active platform admin session token below.
                </p>
                <div className="flex gap-2">
                  <input
                    type="password"
                    placeholder="Admin Bearer Token"
                    onChange={(e) => setAdminToken(e.target.value)}
                    value={adminToken}
                    className={INPUT_CLASS}
                  />
                  <a
                    href="/admin"
                    className="px-4 py-2.5 rounded-lg bg-slate-900 text-white text-xs font-semibold whitespace-nowrap shrink-0 flex items-center"
                  >
                    Open /admin
                  </a>
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      {/* Quiet Footer */}
      <footer className="bg-white border-t border-slate-200 py-8 px-4 sm:px-6">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
          <p>STOQWISE SMS Gateway · Self-Hosted Android SMS Infrastructure</p>
          <div className="flex items-center gap-5">
            <a href="/" className="hover:text-slate-900">
              STOQWISE Parcel Platform
            </a>
            <button type="button" onClick={() => navigate('docs')} className="hover:text-slate-900 cursor-pointer">
              API Docs
            </button>
            <button type="button" onClick={() => navigate('download')} className="hover:text-slate-900 cursor-pointer">
              Android APK
            </button>
          </div>
        </div>
      </footer>

      <OfflineIndicator />
    </div>
  );
};
