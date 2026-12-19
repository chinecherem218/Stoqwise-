import React, { useState } from 'react';
import { Mail, ShieldCheck } from 'lucide-react';
import { safeApiHref } from '../utils/api';

interface FooterProps {
  className?: string;
}

export const Footer: React.FC<FooterProps> = ({ className = '' }) => {
  const [apkChecking, setApkChecking] = useState(false);
  const [apkMessage, setApkMessage] = useState<string | null>(null);

  const handleFooterInstall = async () => {
    if (apkChecking) return;
    setApkChecking(true);
    setApkMessage(null);
    try {
      const res = await fetch(`/api/app-release/latest?t=${Date.now()}`, {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok || !data?.downloadUrl) {
        setApkMessage(
          typeof data?.error === 'string' && data.error.trim()
            ? data.error.trim()
            : 'No STOQWISE Android APK release is currently available.'
        );
        return;
      }
      const safeHref = safeApiHref(String(data.downloadUrl));
      if (!safeHref) {
        setApkMessage('The APK download link returned by the server is invalid.');
        return;
      }
      const link = document.createElement('a');
      link.href = safeHref;
      link.download = String(data.fileName || 'Stoqwise.apk');
      link.rel = 'noopener';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setApkMessage(`Downloading ${data.fileName || 'Stoqwise.apk'}…`);
    } catch {
      setApkMessage('Unable to reach release server. Please try again.');
    } finally {
      setApkChecking(false);
    }
  };

  return (
    <footer className={`bg-[#101C36] text-slate-300 relative overflow-hidden ${className}`}>
      {/* Refined Top Accent Hairline */}
      <div
        aria-hidden="true"
        className="h-1 w-full bg-gradient-to-r from-[#2457D6] via-[#FF922E] to-[#2457D6]"
      />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-12 relative z-10">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-8 lg:gap-12">
          {/* Brand & Platform Overview */}
          <div className="md:col-span-5 space-y-3">
            <div className="flex items-center gap-2.5">
              <img
                src="/assets/aistudio/1794745645915_b3e090ec.jpg"
                alt="STOQWISE Logo"
                className="w-8 h-8 rounded-lg object-cover bg-white ring-1 ring-white/20 shrink-0"
              />
              <span className="font-bold text-lg tracking-tight text-white">STOQWISE</span>
            </div>
            <p className="text-xs sm:text-[13px] text-slate-300/85 leading-relaxed max-w-md">
              STOQWISE connects transport carriers and simplifies parcel management and storekeeping. Manage parcel registrations, waybills, storage, dispatch, and collections across branches cleanly.
            </p>
            <div className="flex items-center gap-2 text-xs text-slate-300 pt-1">
              <ShieldCheck className="w-4 h-4 text-[#FF922E] shrink-0" />
              <span>Verified Transport Network &amp; Audit Integrity</span>
            </div>
          </div>

          {/* Complaints & Customer Support */}
          <div className="md:col-span-4 space-y-2.5 md:border-l md:border-white/10 md:pl-8">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-white">
              Complaints &amp; Customer Support
            </h3>
            <p className="text-xs text-slate-300/80 leading-relaxed">
              For parcel disputes, consignment verification issues, or terminal support requests:
            </p>
            <div className="pt-1">
              <span className="text-[11px] uppercase tracking-wider text-slate-400 block mb-1">
                Direct Resolution Desk
              </span>
              <a
                href="mailto:stoqwise@gmail.com"
                className="inline-flex items-center gap-2 text-xs sm:text-sm font-semibold text-[#EEF4FF] hover:text-[#FF922E] hover:underline break-all transition-colors"
              >
                <Mail className="w-4 h-4 text-[#FF922E] shrink-0" />
                <span>stoqwise@gmail.com</span>
              </a>
            </div>
          </div>

          {/* General Enquiries */}
          <div className="md:col-span-3 space-y-2.5 md:border-l md:border-white/10 md:pl-8">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-white">
              General Enquiries
            </h3>
            <p className="text-xs text-slate-300/80 leading-relaxed">
              Carrier onboarding, company codes, and commercial partnerships:
            </p>
            <div className="pt-1">
              <span className="text-[11px] uppercase tracking-wider text-slate-400 block mb-1">
                Official Enquiries Email
              </span>
              <a
                href="mailto:stoqgroups@gmail.com"
                className="inline-flex items-center gap-2 text-xs sm:text-sm font-semibold text-[#EEF4FF] hover:text-[#FF922E] hover:underline break-all transition-colors"
              >
                <Mail className="w-4 h-4 text-[#2457D6] shrink-0" />
                <span>stoqgroups@gmail.com</span>
              </a>
            </div>
          </div>
        </div>

        {/* Legal & Compliance Bar */}
        <div className="mt-10 pt-6 border-t border-white/10 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-400">
          <p>© {new Date().getFullYear()} STOQWISE Transport Network. All rights reserved.</p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              disabled={apkChecking}
              onClick={handleFooterInstall}
              className="text-slate-300 hover:text-white hover:underline transition-colors cursor-pointer disabled:opacity-60"
            >
              {apkChecking ? 'Checking release…' : 'Install STOQWISE'}
            </button>
            <span className="text-slate-600">·</span>
            <a href="/terms" className="text-slate-300 hover:text-white hover:underline transition-colors">
              Terms of Service
            </a>
            <span className="text-slate-600">·</span>
            <a href="/privacy" className="text-slate-300 hover:text-white hover:underline transition-colors">
              Privacy Policy
            </a>
            <span className="text-slate-600">·</span>
            <a href="/about" className="text-slate-300 hover:text-white hover:underline transition-colors">
              About Us
            </a>
            <span className="text-slate-600">·</span>
            <span>Unique Waybill Code Guarantee</span>
          </div>
        </div>
        {apkMessage && (
          <p role="status" className="mt-3 text-center sm:text-right text-xs text-[#C5D6F5]">
            {apkMessage}
          </p>
        )}
      </div>
    </footer>
  );
};
