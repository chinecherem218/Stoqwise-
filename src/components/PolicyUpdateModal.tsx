import React, { useState } from 'react';
import { ShieldCheck, AlertTriangle, ArrowRight, LogOut, ExternalLink } from 'lucide-react';
import { CURRENT_POLICY_VERSIONS } from '../types';
import { ModalPortal } from './ModalPortal';

interface PolicyUpdateModalProps {
  pendingTerms: boolean;
  pendingPrivacy: boolean;
  currentTermsVersion: string;
  currentPrivacyVersion: string;
  onAcceptSuccess: () => void;
  onDecline: () => void;
  onViewDocument: (doc: 'terms' | 'privacy') => void;
  userId: string;
  companyId: string;
}

export const PolicyUpdateModal: React.FC<PolicyUpdateModalProps> = ({
  pendingTerms,
  pendingPrivacy,
  currentTermsVersion,
  currentPrivacyVersion,
  onAcceptSuccess,
  onDecline,
  onViewDocument,
  userId,
  companyId,
}) => {
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [acceptedPrivacy, setAcceptedPrivacy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (pendingTerms && !acceptedTerms) {
      setError('You must explicitly review and accept the updated Terms of Service to continue.');
      return;
    }
    if (pendingPrivacy && !acceptedPrivacy) {
      setError('You must explicitly review and accept the updated Privacy Policy to continue.');
      return;
    }

    setLoading(true);

    try {
      const res = await fetch('/api/auth/accept-policies', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': userId,
          'x-company-id': companyId,
        },
        body: JSON.stringify({
          acceptTerms: pendingTerms ? acceptedTerms : false,
          acceptPrivacy: pendingPrivacy ? acceptedPrivacy : false,
          termsVersion: currentTermsVersion || CURRENT_POLICY_VERSIONS.terms_of_service,
          privacyVersion: currentPrivacyVersion || CURRENT_POLICY_VERSIONS.privacy_policy,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to record policy acceptance.');
      }

      onAcceptSuccess();
    } catch (err: any) {
      setError(err.message || 'Error recording acceptance. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <ModalPortal>
      <div
        role="dialog"
        aria-modal="true"
        className="fixed inset-0 z-[120] bg-[#0B152A]/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-hidden"
      >
        <div className="bg-white rounded-3xl max-w-xl w-full max-h-[90vh] overflow-y-auto overscroll-contain shadow-2xl border border-[#C5D6F5] animate-stoq-modal">
        {/* Deep Navy Modal Header */}
        <div className="bg-stoq-navy-mesh text-white p-6 flex items-start gap-3.5 border-b border-white/10">
          <div className="w-11 h-11 rounded-2xl bg-[#2457D6]/25 border border-[#2457D6]/40 text-[#FF922E] flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold tracking-tight text-white">
              Legal Agreement &amp; Policy Acceptance
            </h2>
            <p className="text-xs sm:text-sm text-[#C5D6F5] mt-1 leading-relaxed">
              Review and accept current STOQWISE legal documents to access protected operations.
            </p>
          </div>
        </div>

        {/* Content & Checkboxes */}
        <form onSubmit={handleSubmit} className="p-6 space-y-5 bg-white">
          <p className="text-xs sm:text-sm text-[#2D3B55] leading-relaxed">
            Review and accept the current STOQWISE Terms of Service and Privacy Policy before continuing. Your acceptance record is stored with a timestamp for account governance.
          </p>

          {error && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs sm:text-sm flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div className="divide-y divide-[#DCE6FA] border border-[#C5D6F5] rounded-2xl bg-[#EEF4FF]/60 overflow-hidden">
            {/* Terms of Service Checkbox */}
            {pendingTerms && (
              <label className="p-4 flex items-start gap-3 cursor-pointer select-none hover:bg-[#EEF4FF] transition-colors">
                <input
                  type="checkbox"
                  checked={acceptedTerms}
                  onChange={(e) => setAcceptedTerms(e.target.checked)}
                  className="w-4 h-4 mt-0.5 rounded text-[#2457D6] focus:ring-[#2457D6] border-[#C5D6F5] cursor-pointer shrink-0"
                />
                <div className="text-xs sm:text-sm text-[#101C36] leading-normal">
                  <span>I have read, understood, and explicitly agree to the </span>
                  <button
                    type="button"
                    onClick={() => onViewDocument('terms')}
                    className="font-semibold text-[#2457D6] hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>STOQWISE Terms of Service</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                  <span className="text-[#5C6F91] text-xs ml-1 font-mono">(v{currentTermsVersion})</span>.
                </div>
              </label>
            )}

            {/* Privacy Policy Checkbox */}
            {pendingPrivacy && (
              <label className="p-4 flex items-start gap-3 cursor-pointer select-none hover:bg-[#EEF4FF] transition-colors">
                <input
                  type="checkbox"
                  checked={acceptedPrivacy}
                  onChange={(e) => setAcceptedPrivacy(e.target.checked)}
                  className="w-4 h-4 mt-0.5 rounded text-emerald-600 focus:ring-emerald-500 border-[#C5D6F5] cursor-pointer shrink-0"
                />
                <div className="text-xs sm:text-sm text-[#101C36] leading-normal">
                  <span>I have read, understood, and consent to the data practices in the </span>
                  <button
                    type="button"
                    onClick={() => onViewDocument('privacy')}
                    className="font-semibold text-emerald-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>STOQWISE Privacy Policy</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                  <span className="text-[#5C6F91] text-xs ml-1 font-mono">(v{currentPrivacyVersion})</span>.
                </div>
              </label>
            )}
          </div>

          <div className="pt-2 flex flex-col sm:flex-row items-center gap-2.5">
            <button
              type="submit"
              disabled={loading || (pendingTerms && !acceptedTerms) || (pendingPrivacy && !acceptedPrivacy)}
              className="w-full sm:flex-1 py-2.5 px-5 min-h-[44px] bg-gradient-to-r from-[#2457D6] to-[#1D46B8] hover:from-[#1D46B8] hover:to-[#101C36] disabled:bg-[#DCE6FA] disabled:from-[#DCE6FA] disabled:to-[#DCE6FA] disabled:text-[#5C6F91] text-white font-semibold rounded-xl transition-all text-sm flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed shadow-xs"
            >
              <span>{loading ? 'Recording Acceptance...' : 'Accept & Proceed'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onDecline}
              className="w-full sm:w-auto px-4 py-2.5 min-h-[44px] bg-[#EEF4FF] hover:bg-rose-50 hover:text-rose-700 border border-[#C5D6F5] text-[#101C36] font-semibold rounded-xl transition-colors text-xs sm:text-sm flex items-center justify-center gap-1.5 cursor-pointer"
              title="Decline and Log Out"
            >
              <LogOut className="w-4 h-4" />
              <span>Decline &amp; Log Out</span>
            </button>
          </div>

          <p className="text-xs text-[#5C6F91] text-center">
            Declining blocks protected operational areas while keeping legal documentation accessible.
          </p>
        </form>
      </div>
    </div>
    </ModalPortal>
  );
};
