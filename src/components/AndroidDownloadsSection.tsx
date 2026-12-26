import React, { useEffect, useState } from 'react';
import { safeApiHref } from '../utils/api';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  RefreshCw,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import type { AndroidAppReleaseStatus } from '../types';
import { usePWAInstall } from '../hooks/usePWAInstall';

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatReleaseDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

interface AndroidDownloadsSectionProps {
  highlightPackageId?: string;
}

export const AndroidDownloadsSection: React.FC<AndroidDownloadsSectionProps> = ({
  highlightPackageId,
}) => {
  const [apps, setApps] = useState<AndroidAppReleaseStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadApps = async (forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(forceRefresh ? '/api/downloads/status?refresh=1' : '/api/downloads/status');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to check Android APK availability.');
      setApps(Array.isArray(data.apps) ? data.apps : []);
    } catch (err: any) {
      setError(err?.message || 'Unable to check download server.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadApps(false);
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Official STOQWISE Android Applications</h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Direct signed APK installers for Android 7.0+ devices — no Google Play Store required.
          </p>
        </div>
        <button
          type="button"
          onClick={() => loadApps(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer min-h-[40px]"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh Availability</span>
        </button>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-medium">
          {error}
        </div>
      )}

      {loading && apps.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-xs font-medium text-slate-600">
          Checking verified APK releases...
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {apps.map((app) => {
            const isMain = app.packageId === 'com.stoqwise.app';
            const isHighlighted = highlightPackageId === app.packageId;
            return (
              <section
                key={app.packageId}
                className={`bg-white rounded-2xl border p-6 flex flex-col justify-between space-y-5 ${
                  isHighlighted ? 'border-[#0D9488] ring-2 ring-[#0D9488]/15' : 'border-slate-200'
                }`}
              >
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div className="relative w-11 h-11 rounded-xl overflow-hidden border border-slate-200 bg-white shrink-0 shadow-2xs">
                        <img
                          src="/assets/aistudio/1794745645915_b3e090ec.jpg"
                          alt={app.appName}
                          className="w-full h-full object-cover"
                        />
                        {!isMain && (
                          <span
                            title="SMS Gateway Companion"
                            className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-tl-md bg-[#0D9488] text-white flex items-center justify-center"
                          >
                            <Smartphone className="w-2.5 h-2.5" />
                          </span>
                        )}
                      </div>
                      <div>
                        <h3 className="text-base font-bold text-slate-900">{app.appName}</h3>
                        <p className="text-xs font-mono text-slate-500">{app.packageId}</p>
                      </div>
                    </div>

                    {app.apkAvailable && app.signatureVerified ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px] font-semibold whitespace-nowrap">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>Published · Verified APK</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-semibold whitespace-nowrap">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        <span>Not Published</span>
                      </span>
                    )}
                  </div>

                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">{app.description}</p>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-3 border-t border-slate-100 text-xs tabular-nums">
                    <div>
                      <span className="text-slate-500 block">Version</span>
                      <span className="font-mono font-semibold text-slate-900">
                        {app.apkAvailable ? `v${app.versionName} (${app.versionCode})` : 'Unavailable'}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Release Date</span>
                      <span className="font-semibold text-slate-900">
                        {app.apkAvailable ? formatReleaseDate(app.publishedAt) : '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">APK Size</span>
                      <span className="font-mono font-semibold text-slate-900">
                        {app.apkAvailable ? formatBytes(app.apkSizeBytes) : '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Download Status</span>
                      <span
                        className={`font-semibold ${
                          app.apkAvailable ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {app.apkAvailable ? 'Ready for Chrome Download' : 'Awaiting Verified Build'}
                      </span>
                    </div>
                    <div className="col-span-2">
                      <span className="text-slate-500 block">Min Android Version</span>
                      <span className="font-semibold text-slate-900">{app.minAndroidVersion}</span>
                    </div>
                  </div>

                  {app.apkAvailable && app.apkSha256 && (
                    <div className="pt-2 space-y-2">
                      <div>
                        <span className="text-[11px] text-slate-500 block mb-1">APK SHA-256 Checksum</span>
                        <code className="block font-mono text-[11px] bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-700 break-all">
                          {app.apkSha256}
                        </code>
                      </div>
                      {app.signingCertSha256 && (
                        <div>
                          <span className="text-[11px] text-slate-500 block mb-1">Signing Certificate SHA-256</span>
                          <code className="block font-mono text-[11px] bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-700 break-all">
                            {app.signingCertSha256}
                          </code>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="pt-2 space-y-3">
                  {app.apkAvailable && safeApiHref(app.apkDownloadUrl) ? (
                    <a
                      href={safeApiHref(app.apkDownloadUrl)}
                      download={isMain ? 'stoqwise.apk' : 'stoqwise-sms-gateway.apk'}
                      className={`w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl text-white text-sm font-semibold transition-colors min-h-[46px] ${
                        isMain
                          ? 'bg-[#2457D6] hover:bg-[#1D46B8]'
                          : 'bg-[#0D9488] hover:bg-[#0F766E]'
                      }`}
                    >
                      <Download className="w-4 h-4 shrink-0" />
                      <span>Download {app.appName} (.apk)</span>
                    </a>
                  ) : (
                    <div className="w-full px-4 py-3 rounded-xl bg-slate-100 border border-slate-200 text-xs font-medium text-slate-600 text-center">
                      Download disabled until a compiled and signature-verified APK is available.
                    </div>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
};

export const DownloadsPageView: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const { isInstalled } = usePWAInstall();

  return (
    <div className="min-h-screen bg-[#F5F8FF] text-[#101C36]">
      <header className="bg-white border-b border-[#DCE6FA] sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#C5D6F5] bg-[#EEF4FF] hover:bg-[#DCE6FA] text-xs font-semibold text-[#101C36] cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to STOQWISE</span>
            </button>
            <img
              src="/assets/aistudio/1794745645915_b3e090ec.jpg"
              alt="STOQWISE Logo"
              className="w-8 h-8 rounded-lg object-cover border border-[#DCE6FA] bg-white shrink-0"
            />
            <span className="font-bold text-base tracking-tight text-[#101C36]">
              STOQWISE Android &amp; PWA Downloads
            </span>
          </div>
          {isInstalled ? (
            <span className="text-xs font-semibold text-emerald-700 whitespace-nowrap">
              Web app installed
            </span>
          ) : (
            <button
              type="button"
              onClick={onBack}
              className="text-xs font-semibold text-[#2457D6] hover:text-[#1D46B8] whitespace-nowrap cursor-pointer"
            >
              Use Install STOQWISE on Home
            </button>
          )}
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-10">
        <div className="space-y-2 max-w-2xl">
          <h1 className="text-2xl sm:text-3xl font-bold text-[#101C36]">
            Download STOQWISE Mobile Applications
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            Choose the STOQWISE parcel operations Android app, install the dedicated SIM SMS Gateway on your company dispatch phone, or add the STOQWISE web app directly to your Chrome home screen.
          </p>
        </div>

        <AndroidDownloadsSection />

        <section className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 space-y-5">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <CheckCircle2 className="w-4 h-4 text-[#0D9488]" />
            <span>How to Install Signed APKs Directly on Android</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-5 text-xs">
            <div className="space-y-1">
              <p className="font-bold text-slate-900">1. Download in Chrome</p>
              <p className="text-slate-600 leading-relaxed">
                Open this page in Chrome on your Android phone and tap the download button for the app you need.
              </p>
            </div>
            <div className="space-y-1">
              <p className="font-bold text-slate-900">2. Allow Chrome Installs</p>
              <p className="text-slate-600 leading-relaxed">
                Tap the downloaded <code className="font-mono">.apk</code> file and enable &quot;Allow from this source&quot; for Chrome when Android prompts.
              </p>
            </div>
            <div className="space-y-1">
              <p className="font-bold text-slate-900">3. Complete Installation</p>
              <p className="text-slate-600 leading-relaxed">
                Confirm Install and launch STOQWISE (parcel operations) or STOQWISE SMS Gateway (SIM transmitter).
              </p>
            </div>
            <div className="space-y-1">
              <p className="font-bold text-slate-900">4. Pair Gateway Phone (If Using SMS)</p>
              <p className="text-slate-600 leading-relaxed">
                Grant SMS and Phone permissions on your gateway phone and scan the QR code from <code className="font-mono">/gateway/dashboard</code>.
              </p>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
};
