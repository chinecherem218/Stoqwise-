import React, { useEffect, useState } from 'react';
import { safeApiHref } from '../../utils/api';
import {
  CheckCircle2,
  Code2,
  FileArchive,
  RefreshCw,
} from 'lucide-react';
import type { GwReleaseStatusPayload } from '../../types';
import { PWAInstallButton } from '../../hooks/usePWAInstall';
import { AndroidDownloadsSection } from '../AndroidDownloadsSection';

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const GatewayDownloadView: React.FC = () => {
  const [status, setStatus] = useState<GwReleaseStatusPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/gateway/downloads/status');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to check Android release availability.');
      setStatus(data);
    } catch (err: any) {
      setError(err?.message || 'Unable to reach download server.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadStatus();
  }, []);

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-10 space-y-10">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 border-b border-slate-200 pb-8">
        <div className="space-y-3 max-w-2xl">
          <p className="text-xs font-semibold text-[#0D9488]">Android App Installer · Direct Chrome Download</p>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900">
            Download STOQWISE Android Apps
          </h1>
          <p className="text-base text-slate-600 leading-relaxed">
            Install the STOQWISE Main Parcel App for branch operations or the STOQWISE SMS Gateway on a company SIM phone, pair via QR code, and grant SMS permissions.
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <PWAInstallButton label="Install Web App (PWA)" />
          <button
            type="button"
            onClick={loadStatus}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer min-h-[40px]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Check Availability</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 font-medium">
          {error}
        </div>
      )}

      {/* Dual Signed Android Apps Section */}
      <AndroidDownloadsSection highlightPackageId="com.stoqwise.smsgateway" />

      {/* Plain-Language Install Steps for Ordinary Android Users */}
      <section className="bg-white rounded-xl border border-slate-200 p-6 sm:p-8 space-y-4">
        <h2 className="text-base font-semibold text-slate-900">How to Install Directly from Chrome on Android</h2>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {[
            {
              step: '01. Download in Chrome',
              desc: 'Tap the APK download button for STOQWISE or STOQWISE SMS Gateway above.',
            },
            {
              step: '02. Allow Chrome Installs',
              desc: 'When Android prompts "Install unknown apps from Chrome", toggle Allow from this source.',
            },
            {
              step: '03. Grant Permissions',
              desc: 'Open STOQWISE SMS Gateway and accept SMS, Phone state, and battery exemption prompts.',
            },
            {
              step: '04. Pair with QR Code',
              desc: 'Tap Add Device in your web dashboard and scan the pairing QR code.',
            },
          ].map((item) => (
            <div key={item.step} className="space-y-1">
              <p className="text-xs font-semibold text-slate-900">{item.step}</p>
              <p className="text-xs text-slate-600 leading-relaxed">{item.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* PWA Clarification Box */}
      <section className="bg-slate-900 text-slate-100 rounded-xl p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1 max-w-2xl">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <CheckCircle2 className="w-4 h-4 text-[#0D9488]" />
            <span>Management Web App (PWA) vs. Native Android SMS App</span>
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">
            Installing the web portal as a PWA gives instant mobile/desktop access to device monitoring, API keys, and message logs—while the native Kotlin Android app (<code className="font-mono text-teal-300">.apk</code>) accesses your phone&apos;s SIM hardware to transmit actual carrier SMS.
          </p>
        </div>
        <div className="shrink-0">
          <PWAInstallButton label="Install Management PWA" />
        </div>
      </section>

      {/* Secondary Developer Source Archive */}
      <section className="bg-white rounded-xl border border-slate-200 p-6 sm:p-7 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-slate-900 font-semibold text-base">
              <Code2 className="w-4 h-4 text-[#2563EB]" />
              <h2>For Developers: Android Studio Source Archive</h2>
            </div>
            <p className="text-xs text-slate-600 max-w-2xl leading-relaxed">
              Ordinary transport staff do not need this download. Engineers can inspect, audit, or customize the full Kotlin + Jetpack Compose project (<code className="font-mono bg-slate-100 px-1 rounded">android-gateway/</code>). Keystores and signing credentials are never included in the source archive.
            </p>
          </div>
          {status?.sourceAvailable && safeApiHref(status.sourceDownloadUrl) ? (
            <a
              href={safeApiHref(status.sourceDownloadUrl)}
              download={status.sourceZipName}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 whitespace-nowrap shrink-0 min-h-[42px]"
            >
              <FileArchive className="w-4 h-4 text-[#2563EB]" />
              <span>
                Download Source ZIP ({formatBytes(status.sourceZipSizeBytes)})
              </span>
            </a>
          ) : (
            <span className="text-xs text-slate-500 whitespace-nowrap">Source ZIP unavailable</span>
          )}
        </div>
      </section>
    </div>
  );
};
