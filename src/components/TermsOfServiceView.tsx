import React, { useEffect } from 'react';
import { Shield, ArrowLeft, Mail, Clock } from 'lucide-react';
import { Footer } from './Footer';
import { CURRENT_POLICY_VERSIONS } from '../types';

interface LegalDocProps {
  onBack?: () => void;
}

const EFFECTIVE_DATE = 'December 26, 2026';

export const TermsOfServiceView: React.FC<LegalDocProps> = ({ onBack }) => {
  useEffect(() => {
    const prevTitle = document.title;
    document.title = 'Terms of Service – STOQWISE Transport Network';

    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const canonicalEl = document.querySelector('link[rel="canonical"]');
    const prevCanonical = canonicalEl?.getAttribute('href') || origin || '/';
    if (canonicalEl && origin) {
      canonicalEl.setAttribute('href', `${origin}/terms`);
    }

    const descEl = document.querySelector('meta[name="description"]');
    const prevDesc = descEl?.getAttribute('content') || '';
    if (descEl) {
      descEl.setAttribute(
        'content',
        'STOQWISE Terms of Service covering transport company accounts, parcel management, STOQWISE AI waybill scanner, read-only STOQWISE AI Assistant, directly hosted STOQWISE SMS Gateway, subscriptions, and referrals.'
      );
    }

    return () => {
      document.title = prevTitle;
      if (canonicalEl) {
        canonicalEl.setAttribute('href', prevCanonical);
      }
      if (descEl && prevDesc) {
        descEl.setAttribute('content', prevDesc);
      }
    };
  }, []);

  return (
    <div className="min-h-screen bg-[#EEF4FF]/60 bg-stoq-dots text-[#101C36] flex flex-col animate-stoq-fade">
      <header className="bg-white/95 backdrop-blur-sm border-b border-[#DCE6FA] sticky top-0 z-30">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-15 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-[#EEF4FF] hover:bg-[#DCE6FA] text-[#101C36] border border-[#C5D6F5] transition-colors cursor-pointer"
                title="Return"
                aria-label="Return"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <div className="flex items-center gap-2.5">
              <img
                src="/assets/aistudio/1794745645915_b3e090ec.jpg"
                alt="STOQWISE Logo"
                className="w-8 h-8 rounded-xl object-cover bg-white border border-[#DCE6FA] shadow-xs shrink-0"
              />
              <span className="font-bold text-lg tracking-tight text-[#101C36]">STOQWISE</span>
            </div>
            <span className="hidden sm:inline-block text-xs font-medium text-[#5C6F91] border-l border-[#DCE6FA] pl-3">
              Terms of Service
            </span>
          </div>
          <a
            href="/privacy"
            className="text-xs font-semibold text-[#2457D6] hover:text-[#1D46B8] hover:underline transition-colors whitespace-nowrap"
          >
            Privacy Policy
          </a>
        </div>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-12">
        <article className="bg-white rounded-3xl border border-[#DCE6FA] shadow-sm overflow-hidden">
          <div className="bg-stoq-navy-mesh text-white px-6 sm:px-10 py-8 sm:py-10 border-b border-white/10">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 border border-white/15 text-xs font-semibold text-[#C5D6F5] mb-4">
              <Shield className="w-3.5 h-3.5 text-[#FF922E]" />
              <span>Legal Agreement · Version {CURRENT_POLICY_VERSIONS.terms_of_service}</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
              STOQWISE Terms of Service
            </h1>
            <p className="text-sm text-[#C5D6F5] mt-2 max-w-2xl leading-relaxed">
              These Terms of Service govern access to and use of the STOQWISE web platform, Progressive Web App (PWA), official Android application, and connected SMS gateway features operated by STOQWISE.
            </p>
            <div className="flex flex-wrap items-center gap-4 mt-5 text-xs text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-[#FF922E]" />
                Effective Date: {EFFECTIVE_DATE}
              </span>
              <span className="text-white/30">·</span>
              <span>Version {CURRENT_POLICY_VERSIONS.terms_of_service}</span>
              <span className="text-white/30">·</span>
              <span>Governing Law: Federal Republic of Nigeria</span>
            </div>
          </div>

          <div className="px-6 sm:px-10 py-8 sm:py-10 space-y-8 text-sm text-[#2A3B5C] leading-relaxed">
            <section className="space-y-2.5">
              <h2 className="text-lg font-bold text-[#101C36]">1. Acceptance of Terms &amp; Eligibility</h2>
              <p>
                By creating a STOQWISE company account, signing in as an authorized staff member, downloading the STOQWISE Android application, or clicking to accept these Terms, you agree to be bound by this Agreement and our{' '}
                <a href="/privacy" className="text-[#2457D6] font-semibold hover:underline">
                  Privacy Policy
                </a>
                .
              </p>
              <p>
                If you register on behalf of a transport company, park operator, or courier business, you represent that you have authority to bind that organization to these Terms and are at least 18 years old. When STOQWISE publishes a material update to these Terms, authenticated users are prompted to review and accept the new version before continuing.
              </p>
            </section>

            <section className="space-y-2.5">
              <h2 className="text-lg font-bold text-[#101C36]">2. Nature of the Platform</h2>
              <p>
                STOQWISE provides operational software for Nigerian transport and parcel storekeeping businesses. The platform includes:
              </p>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>Multi-branch company accounts, role-based staff access, and unique 6-character waybill code generation.</li>
                <li>Parcel intake, arrival, collection, storage location tracking, damaged-parcel logging, and optional parcel/damage photo attachments uploaded by authorized staff.</li>
                <li>Waybill Price and Storekeeping Price recording and payment-status tracking (Paid / Not Paid).</li>
                <li>Driver and vehicle fleet management, storekeeper tools, PDF waybill receipt generation, and Excel/spreadsheet exports.</li>
                <li>World Search (exact complete waybill code lookup across STOQWISE&apos;s participating network, not restricted to a single branch).</li>
                <li>Optional camera or gallery AI waybill scanning to pre-fill registration forms when online.</li>
                <li>An integrated, general-purpose and STOQWISE-connected <strong>AI Assistant</strong> featuring Fast and Deep reasoning modes, voice input/output, image and document analysis, optional web search, and strictly read-only lookup of authorized company records.</li>
                <li>Optional automated SMS notification integration via the official <strong>STOQWISE SMS Gateway</strong> hosted and served directly by STOQWISE with SHA-256 verification and no external code-repository redirects, plus manual WhatsApp message link generation (which opens the user&apos;s WhatsApp client rather than sending automatically).</li>
                <li>Offline-capable Progressive Web App (PWA) caching and offline parcel registration queuing. Offline registrations receive a temporary local reference (e.g., <span className="font-mono text-xs">TEMP-xxxx</span>) that automatically converts into a permanent unique 6-character waybill code based on the parcel count once connectivity returns.</li>
              </ul>
              <p className="font-medium text-[#101C36] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl p-3.5">
                STOQWISE is a software provider only. We do not transport, store, insure, inspect, or take physical custody of parcels, and we are not a party to carriage contracts between transport companies, drivers, senders, or receivers.
              </p>
            </section>

            <section className="space-y-2.5">
              <h2 className="text-lg font-bold text-[#101C36]">3. Accounts, Security &amp; Staff Responsibilities</h2>
              <p>
                Each transport company is responsible for safeguarding its company code, staff login credentials, and registered email addresses. Email ownership verification and password recovery are processed via Firebase Authentication.
              </p>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>Company administrators must assign appropriate branch and role permissions and promptly deactivate accounts of departing staff.</li>
                <li>You must provide accurate company, branch, and collection-address information and keep it up to date.</li>
                <li>You are solely responsible for all records, parcel releases, and messages created under your company&apos;s staff accounts.</li>
              </ul>
            </section>

            <section className="space-y-2.5">
              <h2 className="text-lg font-bold text-[#101C36]">4. Optional AI Waybill Scanner &amp; STOQWISE AI Assistant</h2>
              <p>
                Where enabled for a company by STOQWISE administration, storekeepers may tap <strong>Scan Waybill</strong> to capture or select a photograph of a paper waybill using their device camera or gallery. When online, STOQWISE processes the image directly using <strong>STOQWISE AI</strong> to extract readable text into form fields quickly.
              </p>
              <p>
                STOQWISE also provides an integrated <strong>STOQWISE AI Assistant</strong> (defaulting to a fast low-latency mode with an optional Deep reasoning toggle) for general-purpose help (writing, math, research, translation, summaries, business planning, coding, voice input/output, image/document analysis, and optional web search) as well as natural-language queries over your authorized STOQWISE records.
              </p>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <strong>Mandatory Human Review:</strong> AI extraction and assistant responses (including calculations, summaries, translations, and web search results) can contain errors, misread handwriting, or cite outdated external pages. Storekeepers must always inspect and verify every scanned field and verify important business figures against live STOQWISE records before acting on them.
                </li>
                <li>
                  <strong>Strictly Read-Only Business Access:</strong> The AI Assistant operates strictly as an advisory, read-only helper for STOQWISE data. It honors your company ownership, assigned branch restrictions, and role permissions (including hiding financial totals unless reporting permission is granted), and it <strong>cannot</strong> independently register waybills, create parcels, record collections, edit records, modify payment statuses, or delete business data.
                </li>
                <li>
                  <strong>No Professional Advice or Liability for Unverified Outputs:</strong> AI Assistant responses do not constitute legal, tax, financial, or professional advice. STOQWISE is not liable for misdirected parcels, wrong phone numbers, failed SMS deliveries, billing errors, or business decisions resulting from unverified scanned or AI-generated outputs.
                </li>
                <li>
                  <strong>Fair Use &amp; Availability:</strong> AI features require an active internet connection and depend on upstream AI service availability. Usage is subject to reasonable per-minute anti-abuse rate limits rather than fixed daily word caps, and manual registration remains available offline and online at all times.
                </li>
              </ul>
            </section>

            <section className="space-y-2.5">
              <h2 className="text-lg font-bold text-[#101C36]">5. Automated SMS Notifications &amp; STOQWISE SMS Gateway</h2>
              <p>
                Transport companies may optionally connect their own Android phone (Android 6.0+ / API 23) and SIM card using the <strong>STOQWISE SMS Gateway</strong> app and its compatible relay API (<span className="font-mono text-xs">api.sms-gate.app</span>) to send automated parcel notifications (e.g., registration, arrival, or collection updates).
              </p>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <strong>Direct Hosting &amp; Software License:</strong> STOQWISE directly hosts and serves the verified signed STOQWISE SMS Gateway APK from STOQWISE infrastructure with SHA-256 checksum verification—users are never redirected to external code repositories to download it. Where open-source software components are included, the applicable{' '}
                  <a href="/api/sms-gateway/license" target="_blank" rel="noopener noreferrer" className="text-[#2457D6] font-semibold hover:underline">
                    open-source license notice
                  </a>{' '}
                  remains accessible inside STOQWISE.
                </li>
                <li>
                  <strong>Carrier Costs &amp; Delivery:</strong> SMS messages are transmitted through your own Android device, SIM card, and mobile network operator. You are solely responsible for airtime, SMS bundles, SIM registration, device battery/connectivity, and telecom delivery outcomes.
                </li>
                <li>
                  <strong>Lawful Messaging &amp; Consent:</strong> You must only send legitimate transactional parcel notifications to senders and receivers whose numbers were lawfully collected for shipment purposes. Unsolicited marketing, spam, fraudulent messages, or harassment are strictly prohibited.
                </li>
                <li>
                  <strong>Daily Statistics:</strong> The SMS status dashboard displays daily counters calculated in West Africa Time (Africa/Lagos) based on message creation date.
                </li>
              </ul>
            </section>

            <section className="space-y-2.5">
              <h2 className="text-lg font-bold text-[#101C36]">6. Android Application, SMS Gateway &amp; PWA Distribution</h2>
              <p>
                Users may install STOQWISE as a Progressive Web App from their browser, download the official STOQWISE Android application via the <strong>Install STOQWISE</strong> button, and download the verified <strong>STOQWISE SMS Gateway</strong> APK directly inside STOQWISE under Automated Messages. Only install apps from official STOQWISE channels and verify displayed version and SHA-256 integrity details when installing APK releases. You are responsible for keeping your device operating system secure.
              </p>
            </section>

            <section className="space-y-2.5">
              <h2 className="text-lg font-bold text-[#101C36]">7. Free Trial, Subscriptions &amp; Billing</h2>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <strong>Free Trial:</strong> Eligible new company accounts receive a free trial (14 days by default unless otherwise configured by STOQWISE administration).
                </li>
                <li>
                  <strong>STOQWISE Subscription Plans:</strong> Continued full access requires an active paid subscription. Standard plans are <strong>STOQWISE PRO (₦10,000/month — up to 2 branches and 3 workers)</strong> and <strong>STOQWISE BUSINESS (₦15,000/month — includes all PRO features, up to 4 branches and 6 workers)</strong>, with optional annual billing. Pricing is subject to change with prior notice shown in the billing section before renewal.
                </li>
                <li>
                  <strong>Manual Payment &amp; Verification:</strong> Subscriptions are currently paid via manual bank transfer with upload of a payment receipt inside the app, followed by manual verification and activation by STOQWISE administration. Submitting altered or fraudulent payment receipts will result in immediate account suspension.
                </li>
                <li>
                  <strong>Subscription Expiry:</strong> If a trial or subscription expires without renewal, your existing parcel records are preserved in restricted read-only / collection custody mode so you can view existing records and handle pending customer collections, while creating new parcels or using automated features (such as waybill scanning) is paused until renewal.
                </li>
                <li>
                  <strong>Refunds:</strong> Activated subscription periods are generally non-refundable except where required by applicable Nigerian law or in the case of a verified duplicate payment.
                </li>
              </ul>
            </section>

            <section className="space-y-2.5">
              <h2 className="text-lg font-bold text-[#101C36]">8. Referral Partner Program</h2>
              <p>
                Registered accounts may optionally share a referral code or link to introduce new transport companies to STOQWISE. Applicable commissions (currently 30% by default, subject to platform configuration) apply only to verified, approved qualifying subscription payments and are processed manually to the bank payout account saved by the referrer. Referral commission percentages are not permanently guaranteed and may change over time. Self-referrals, fabricated accounts, or abusive sign-ups are void and may result in forfeiture of pending commissions.
              </p>
              <p className="font-medium text-[#101C36] bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl p-3.5">
                STOQWISE reserves the right to modify, adjust, suspend or discontinue its referral programme at any time, including changing referral commission percentages, eligibility requirements, reward structures and other programme conditions, subject to applicable law. Any changes will be communicated through appropriate official channels.
              </p>
            </section>

            <section className="space-y-2.5">
              <h2 className="text-lg font-bold text-[#101C36]">9. Data Ownership, NDPA 2023 &amp; Acceptable Use</h2>
              <p>
                Each transport company retains ownership of the parcel, customer, driver, and branch records it enters into STOQWISE. Under the <strong>Nigeria Data Protection Act 2023 (NDPA 2023)</strong>, the transport company acts as the <strong>Data Controller</strong> for sender, receiver, and third-party customer data it records, and STOQWISE acts as its <strong>Data Processor</strong>. You warrant that you have a valid lawful basis (and have provided any required privacy notice) before recording personal data, uploading waybill or parcel photos, or sending SMS notifications through STOQWISE.
              </p>
              <p>You agree not to:</p>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>Use STOQWISE for unlawful, fraudulent, or prohibited shipments.</li>
                <li>Attempt to bypass authentication, access another company&apos;s private records, scrape endpoints, or disrupt platform availability.</li>
                <li>Upload malware, executable scripts, or content that infringes another party&apos;s rights.</li>
              </ul>
            </section>

            <section className="space-y-2.5">
              <h2 className="text-lg font-bold text-[#101C36]">10. Offline Mode, Backups &amp; Service Availability</h2>
              <p>
                We strive to keep STOQWISE reliable, but uninterrupted operation cannot be guaranteed due to internet outages, maintenance, or third-party infrastructure issues (including hosting, Firebase, STOQWISE AI cloud infrastructure, the STOQWISE SMS Gateway / <span className="font-mono text-xs">api.sms-gate.app</span> SMS relay, and mobile telecom carriers). Offline queued registrations are stored in your device&apos;s browser storage with a temporary local reference (such as <span className="font-mono text-xs">TEMP-xxxx</span>) until synced; when internet connectivity returns, STOQWISE automatically syncs the record and assigns a permanent unique 6-character waybill code based on the parcel count. Staff should provide customers with the final synced permanent waybill code rather than the temporary offline reference. Clearing browser data before syncing may erase unsynced drafts. Companies should export periodic backups of critical records using the built-in Excel export feature.
              </p>
            </section>

            <section className="space-y-2.5">
              <h2 className="text-lg font-bold text-[#101C36]">11. Limitation of Liability &amp; Indemnity</h2>
              <p>
                To the fullest extent permitted by Nigerian law, STOQWISE is provided &ldquo;as is&rdquo; and &ldquo;as available.&rdquo; STOQWISE is not liable for indirect, incidental, or consequential damages, lost profits, lost or damaged physical parcels, telecom SMS delays, third-party open-source SMS gateway app interruptions, or unverified OCR/AI extraction and AI Assistant outputs. Our total aggregate liability for any claim arising from your use of the platform will not exceed the total subscription fees paid by your company to STOQWISE during the twelve (12) months preceding the claim. You agree to indemnify STOQWISE against third-party claims arising from your unlawful use of the platform, your shipments, or your breach of the NDPA 2023.
              </p>
            </section>

            <section className="space-y-2.5">
              <h2 className="text-lg font-bold text-[#101C36]">12. Suspension, Termination &amp; Governing Law</h2>
              <p>
                We may suspend or terminate access if a company breaches these Terms, submits fraudulent payment proof, sends unlawful spam via an integrated SMS gateway, or poses a security risk. You may stop using STOQWISE or request account/data deletion at any time by contacting support. These Terms are governed by the laws of the <strong>Federal Republic of Nigeria</strong>, and disputes that cannot be resolved amicably shall be submitted to the competent courts of Nigeria.
              </p>
            </section>

            <section className="pt-4 border-t border-[#DCE6FA] space-y-2">
              <h2 className="text-lg font-bold text-[#101C36]">13. Contact Information</h2>
              <p>For questions about these Terms, billing, disputes, or account requests:</p>
              <div className="flex flex-col sm:flex-row gap-3 pt-1">
                <a
                  href="mailto:stoqwise@gmail.com"
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#EEF4FF] border border-[#C5D6F5] text-xs font-semibold text-[#101C36] hover:border-[#2457D6] transition-colors"
                >
                  <Mail className="w-4 h-4 text-[#2457D6]" />
                  <span>Support &amp; Disputes: stoqwise@gmail.com</span>
                </a>
                <a
                  href="mailto:stoqgroups@gmail.com"
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#EEF4FF] border border-[#C5D6F5] text-xs font-semibold text-[#101C36] hover:border-[#2457D6] transition-colors"
                >
                  <Mail className="w-4 h-4 text-[#FF922E]" />
                  <span>General &amp; Legal: stoqgroups@gmail.com</span>
                </a>
              </div>
            </section>
          </div>
        </article>
      </main>

      <Footer />
    </div>
  );
};
