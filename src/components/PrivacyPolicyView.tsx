import React, { useEffect } from 'react';
import { Lock, ArrowLeft, Mail, Clock } from 'lucide-react';
import { Footer } from './Footer';
import { CURRENT_POLICY_VERSIONS } from '../types';

interface LegalDocProps {
  onBack?: () => void;
}

const EFFECTIVE_DATE = 'December 26, 2026';

export const PrivacyPolicyView: React.FC<LegalDocProps> = ({ onBack }) => {
  useEffect(() => {
    const prevTitle = document.title;
    document.title = 'Privacy Policy – STOQWISE Transport Network';

    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const canonicalEl = document.querySelector('link[rel="canonical"]');
    const prevCanonical = canonicalEl?.getAttribute('href') || origin || '/';
    if (canonicalEl && origin) {
      canonicalEl.setAttribute('href', `${origin}/privacy`);
    }

    const descEl = document.querySelector('meta[name="description"]');
    const prevDesc = descEl?.getAttribute('content') || '';
    if (descEl) {
      descEl.setAttribute(
        'content',
        'STOQWISE Privacy Policy aligned with the Nigeria Data Protection Act 2023 (NDPA 2023), covering parcel data, STOQWISE AI waybill scanner, read-only STOQWISE AI Assistant, and directly hosted STOQWISE SMS Gateway.'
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
              Privacy Policy
            </span>
          </div>
          <a
            href="/terms"
            className="text-xs font-semibold text-[#2457D6] hover:text-[#1D46B8] hover:underline transition-colors whitespace-nowrap"
          >
            Terms of Service
          </a>
        </div>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-12">
        <article className="bg-white rounded-3xl border border-[#DCE6FA] shadow-sm overflow-hidden">
          <div className="bg-stoq-navy-mesh text-white px-6 sm:px-10 py-8 sm:py-10 border-b border-white/10">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 border border-white/15 text-xs font-semibold text-[#C5D6F5] mb-4">
              <Lock className="w-3.5 h-3.5 text-[#FF922E]" />
              <span>NDPA 2023 Compliant Notice · Version {CURRENT_POLICY_VERSIONS.privacy_policy}</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
              STOQWISE Privacy Policy
            </h1>
            <p className="text-sm text-[#C5D6F5] mt-2 max-w-2xl leading-relaxed">
              This Privacy Policy explains honestly and transparently what personal data STOQWISE collects, how it is processed across our web app, PWA, and Android distribution, who receives it, and your rights under the Nigeria Data Protection Act 2023 (NDPA 2023).
            </p>
            <div className="flex flex-wrap items-center gap-4 mt-5 text-xs text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-[#FF922E]" />
                Effective Date: {EFFECTIVE_DATE}
              </span>
              <span className="text-white/30">·</span>
              <span>Version {CURRENT_POLICY_VERSIONS.privacy_policy}</span>
              <span className="text-white/30">·</span>
              <span>Nigeria Data Protection Act 2023</span>
            </div>
          </div>

          <div className="px-6 sm:px-10 py-8 sm:py-10 space-y-8 text-sm text-[#2A3B5C] leading-relaxed">
            <section className="space-y-2.5">
              <h2 className="text-lg font-bold text-[#101C36]">1. Who We Are &amp; Data Controller vs. Processor Roles</h2>
              <p>
                STOQWISE operates the STOQWISE parcel management and storekeeping software platform. You can reach our privacy contact desk at{' '}
                <a href="mailto:stoqwise@gmail.com" className="text-[#2457D6] font-semibold hover:underline">
                  stoqwise@gmail.com
                </a>{' '}
                or{' '}
                <a href="mailto:stoqgroups@gmail.com" className="text-[#2457D6] font-semibold hover:underline">
                  stoqgroups@gmail.com
                </a>
                .
              </p>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <strong>STOQWISE as Data Controller:</strong> For transport company registration details, staff user accounts, subscription payment proofs, referral partner payout records, policy acceptance logs, and platform security/audit records.
                </li>
                <li>
                  <strong>STOQWISE as Data Processor:</strong> For sender, receiver, driver, and customer parcel records uploaded or entered by transport companies (including records scanned via the optional AI waybill scanner or queried read-only through the STOQWISE AI Assistant). In these cases, the relevant transport company is the <strong>Data Controller</strong> responsible for determining why the data is collected and ensuring a lawful basis under the NDPA 2023.
                </li>
              </ul>
            </section>

            <section className="space-y-2.5">
              <h2 className="text-lg font-bold text-[#101C36]">2. Personal Data We Collect</h2>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <strong>Company &amp; Account Data:</strong> Company name, company code, branch names and collection addresses, staff full names, email addresses, usernames, phone numbers, assigned roles/permissions, and hashed passwords (we never store plaintext passwords).
                </li>
                <li>
                  <strong>Consignment &amp; Parcel Data:</strong> Unique 6-character waybill codes (replacing temporary local offline references such as <span className="font-mono text-xs">TEMP-xxxx</span> once synced online), sender and receiver names and phone numbers, origin and destination cities/parks, parcel descriptions, package counts, storage shelf locations, Waybill Price and Storekeeping Price amounts/payment statuses, arrival/collection timestamps, and any parcel or damage photographs explicitly uploaded by authorized staff.
                </li>
                <li>
                  <strong>Fleet &amp; Driver Data:</strong> Driver names, phone numbers, and vehicle/plate numbers entered by the transport company.
                </li>
                <li>
                  <strong>Waybill Scanner Images:</strong> When a storekeeper captures or selects a paper waybill photo using the optional <strong>Scan Waybill</strong> button (camera or gallery), the image is resized/optimized in the browser when needed for fast upload and sent transiently to our server for single-pass direct AI text extraction. Waybill scan images are <strong>not</strong> stored in a permanent waybill-scan archive table; only an operational audit log entry (recording user, timestamp, extraction mode, and field count) is retained. Separate parcel or damage photos uploaded on the form <em>are</em> saved as part of the consignment record.
                </li>
                <li>
                  <strong>AI Assistant Conversations, Attachments &amp; Usage Logs:</strong> When you use the integrated STOQWISE AI Assistant, we store your conversation threads (title, provider, model, message count, and preview), message text (user prompts and assistant replies), attachment metadata (such as file name, type, and size), web search source citations, and usage logs (provider, model, feature such as chat, transcribe, or text-to-speech, character/token counts, and timestamps) in our managed PostgreSQL database so you can view, continue, or delete your chats. Raw images, documents, and voice audio clips uploaded to the assistant are sent transiently for processing and are <strong>not</strong> saved in a permanent media archive table.
                </li>
                <li>
                  <strong>Automated SMS Gateway Data:</strong> If a company enables SMS automation using the directly hosted <strong>STOQWISE SMS Gateway</strong> and its compatible relay API (<span className="font-mono text-xs">api.sms-gate.app</span>), we store the gateway configuration credentials (encrypted at rest using AES-256-GCM) and SMS delivery logs containing recipient name, recipient phone number, waybill code, message body, event type, and delivery status timestamps.
                </li>
                <li>
                  <strong>Billing &amp; Referral Data:</strong> Subscription plan selections, transfer references, uploaded bank-transfer payment proof images, approval timestamps, and (for optional referral partners) bank name, account name, and account number. Referral bank payout details are visible only to the referral partner and STOQWISE platform administration.
                </li>
                <li>
                  <strong>Audit &amp; Compliance Logs:</strong> Policy acceptance records capturing user ID, company ID, document type, version accepted, acceptance timestamp, IP address, and browser user agent, as well as operational activity logs (e.g., consignment creation, status updates, and scans).
                </li>
              </ul>
            </section>

            <section className="space-y-2.5">
              <h2 className="text-lg font-bold text-[#101C36]">3. Lawful Bases &amp; How We Use Personal Data (NDPA 2023)</h2>
              <p>Under Section 25 of the NDPA 2023, we process personal data only where a valid lawful basis applies:</p>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <strong>Performance of a Contract:</strong> To create and maintain company/staff accounts, generate waybill codes, track parcels across branches, issue PDF receipts, verify subscriptions, and pay referral commissions.
                </li>
                <li>
                  <strong>Consent:</strong> Where you opt in to optional features such as uploading a waybill photo for AI scanning, using the AI Assistant (including voice transcription, text-to-speech, image/document analysis, or web search), enabling referral payouts, or receiving non-essential communications.
                </li>
                <li>
                  <strong>Legal Obligation:</strong> To maintain policy acceptance audit records, comply with lawful requests from Nigerian authorities, and fulfill NDPA 2023 accountability duties.
                </li>
                <li>
                  <strong>Legitimate Interests:</strong> To prevent duplicate registrations, detect fraudulent payment receipts or abuse, secure user accounts, and troubleshoot service reliability, balanced against your rights and freedoms.
                </li>
              </ul>
              <p>We do <strong>not</strong> sell personal data or rent customer phone numbers to third-party marketers.</p>
            </section>

            <section className="space-y-2.5">
              <h2 className="text-lg font-bold text-[#101C36]">4. Automated Processing &amp; AI Transparency</h2>
              <p>
                Our optional waybill scanner and integrated <strong>STOQWISE AI Assistant</strong> run on <strong>STOQWISE AI</strong> (with a Fast mode for everyday answers and an optional Deep mode for complex reasoning, plus voice transcription and speech features). We send stateless requests with server-side storage disabled where supported. Prompts, uploaded waybill/assistant images, documents, voice clips, optional web search queries (only when Web Search is enabled), and authorized read-only query results returned during a turn are transmitted securely to our cloud AI processing infrastructure for inference.
              </p>
              <p>
                When answering STOQWISE-specific questions, the AI Assistant uses strictly <strong>read-only</strong> database tools scoped to your authenticated company, assigned branch restrictions, and role permissions (financial totals are withheld unless reporting permission is granted). The assistant cannot create, update, mark collected, or delete business records, and STOQWISE does not make automated decisions with legal or similarly significant effects without human involvement.
              </p>
            </section>

            <section className="space-y-2.5">
              <h2 className="text-lg font-bold text-[#101C36]">5. Third-Party Service Providers &amp; Cross-Border Transfers</h2>
              <p>
                To run STOQWISE reliably, certain data is processed by external infrastructure providers whose servers may be located outside Nigeria:
              </p>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <strong>Managed PostgreSQL Hosting:</strong> Stores company, staff, consignment, AI conversation/message/usage, SMS log, billing, referral, and audit records.
                </li>
                <li>
                  <strong>Firebase Authentication (Google LLC):</strong> Handles email verification links, password recovery emails, and identity token verification.
                </li>
                <li>
                  <strong>STOQWISE AI Cloud Processing:</strong> Processes waybill scanner images transiently and powers the optional <strong>STOQWISE AI</strong> Assistant (chat, Fast/Deep modes, image/document analysis, voice transcription, text-to-speech, and optional web search).
                </li>
                <li>
                  <strong>STOQWISE SMS Gateway &amp; Telecom Carriers:</strong> STOQWISE directly hosts the verified <strong>STOQWISE SMS Gateway</strong> APK (with applicable{' '}
                  <a href="/api/sms-gateway/license" target="_blank" rel="noopener noreferrer" className="text-[#2457D6] font-semibold hover:underline">
                    open-source license notice
                  </a>
                  ) so users download it directly from STOQWISE without being redirected to external code repositories. Only platform administrators can trigger server-side checks to verify and refresh the hosted APK. When a company enables SMS automation, recipient phone numbers and message text are relayed through the compatible gateway API (such as <span className="font-mono text-xs">api.sms-gate.app</span>) to the company&apos;s own Android phone and Nigerian mobile network operator.
                </li>
              </ul>
              <p>
                Where personal data is transferred outside Nigeria, we take reasonable steps consistent with the NDPA 2023 (such as using reputable providers, encrypted HTTPS transport, minimizing transmitted fields, and disabling stateful AI prompt storage) to protect that data.
              </p>
            </section>

            <section className="space-y-2.5">
              <h2 className="text-lg font-bold text-[#101C36]">6. Local Browser Storage, Cookies &amp; Offline PWA</h2>
              <p>STOQWISE uses browser storage strictly for core app functionality—not third-party advertising trackers:</p>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <strong>localStorage:</strong> Stores your active user session metadata and UI preferences. (Platform owner admin session tokens are kept in page memory only and stored hashed on the server.)
                </li>
                <li>
                  <strong>sessionStorage:</strong> Holds temporary form drafts while registering a parcel or company, plus short-lived deduplication records for recently scanned waybills within the active tab.
                </li>
                <li>
                  <strong>IndexedDB:</strong> Caches offline consignment drafts (including temporary local references like <span className="font-mono text-xs">TEMP-xxxx</span> that convert into permanent unique 6-character codes once synced online), pending photo attachments, and offline sync queues so storekeepers can work during poor connectivity.
                </li>
                <li>
                  <strong>Service Worker / Cache Storage:</strong> Caches static app assets so the PWA loads reliably and remains accessible when offline.
                </li>
              </ul>
            </section>

            <section className="space-y-2.5">
              <h2 className="text-lg font-bold text-[#101C36]">7. Security Safeguards (Honest Summary)</h2>
              <p>We apply practical technical controls that are actively implemented in STOQWISE today:</p>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>User and administrator passwords are hashed using Node.js <span className="font-mono text-xs">crypto.scrypt</span> with a unique random salt per account.</li>
                <li>Platform administrator session tokens are stored as SHA-256 hashes on the server.</li>
                <li>Saved SMS gateway credentials/secrets are encrypted at rest in the database using <strong>AES-256-GCM</strong>.</li>
                <li>Database queries use parameterized queries via Drizzle ORM to guard against SQL injection.</li>
                <li>Role-based permissions and company-scoped access checks isolate each transport company&apos;s operational records (aside from exact 6-character code lookups in World Search) and restrict every AI Assistant database tool query to strictly read-only, authorized records.</li>
                <li>AI Assistant routes require verified authentication (supporting Firebase ID token verification and authenticated sessions), apply per-minute anti-abuse rate limits, and render AI markdown safely without raw HTML injection.</li>
                <li>The hosted STOQWISE SMS Gateway APK is verified using SHA-256 checksums and APK/ZIP structure validation, and served directly as an attachment with <span className="font-mono text-xs">X-Content-Type-Options: nosniff</span> and <span className="font-mono text-xs">Cache-Control: no-store</span>.</li>
                <li>API keys and integration tokens (such as AI scanning and AI Assistant credentials) are kept strictly on the server and never sent to browsers.</li>
              </ul>
              <p className="text-xs text-[#5C6F91] bg-slate-50 border border-slate-200 rounded-xl p-3">
                <strong>Transparency Note:</strong> No online system is completely immune to risk. STOQWISE does not currently claim ISO 27001 or SOC 2 certification, and general consignment text fields (such as parcel descriptions and customer names) are stored in standard managed database tables rather than client-side end-to-end encrypted storage.
              </p>
            </section>

            <section className="space-y-2.5">
              <h2 className="text-lg font-bold text-[#101C36]">8. Data Retention &amp; Deletion</h2>
              <p>
                We retain account, parcel, AI Assistant conversation/usage, SMS log, billing, and audit records for as long as the transport company&apos;s account remains active (including during expired subscription custody mode so existing parcels can still be verified and collected) or as needed to resolve disputes and meet legal obligations. Users may delete individual AI Assistant conversation threads directly inside the app at any time. STOQWISE does not currently run an automated background erasure schedule for expired accounts; instead, account owners or authorized data subjects may request deletion manually by emailing{' '}
                <a href="mailto:stoqwise@gmail.com" className="text-[#2457D6] font-semibold hover:underline">
                  stoqwise@gmail.com
                </a>
                .
              </p>
            </section>

            <section className="space-y-2.5">
              <h2 className="text-lg font-bold text-[#101C36]">9. Personal Data Breach Notification</h2>
              <p>
                In the event of a confirmed personal data breach likely to result in a risk to individuals&apos; rights and freedoms, STOQWISE will investigate promptly, take steps to contain the incident, notify affected transport companies (and, where required as a Data Controller under the NDPA 2023, notify the <strong>Nigeria Data Protection Commission (NDPC)</strong> within 72 hours of becoming aware of the breach, and affected individuals without undue delay where high risk exists).
              </p>
            </section>

            <section className="space-y-2.5">
              <h2 className="text-lg font-bold text-[#101C36]">10. Your Rights Under the NDPA 2023</h2>
              <p>Subject to lawful exceptions and identity verification, you have the right to:</p>
              <ul className="list-disc pl-5 space-y-1.5">
                <li><strong>Access:</strong> Request confirmation of whether we process your personal data and obtain a copy of it.</li>
                <li><strong>Rectification:</strong> Request correction of inaccurate or incomplete personal data.</li>
                <li><strong>Erasure:</strong> Request deletion of personal data where it is no longer necessary or where no lawful basis remains.</li>
                <li><strong>Restriction of Processing:</strong> Request that we limit how your data is used in specified circumstances.</li>
                <li><strong>Data Portability:</strong> Request your data in a structured, commonly used, machine-readable format (companies can also export parcel data directly to Excel).</li>
                <li><strong>Objection &amp; Withdrawal of Consent:</strong> Object to processing based on legitimate interests or withdraw consent where processing relies on consent.</li>
                <li><strong>Human Review:</strong> Request human review of any automated processing output (already built into our waybill scanner workflow).</li>
                <li>
                  <strong>Right to Lodge a Complaint:</strong> If you believe your privacy rights have been infringed and we have not resolved your concern, you may lodge a complaint with the{' '}
                  <strong>Nigeria Data Protection Commission (NDPC)</strong> (Nigeria&apos;s supervisory authority established under the NDPA 2023, via <span className="font-medium">ndpc.gov.ng</span> or <span className="font-medium">info@ndpc.gov.ng</span>).
                </li>
              </ul>
              <p className="text-xs text-[#5C6F91]">
                If you are a parcel sender or receiver seeking access to or deletion of shipment records held by a specific transport company, please contact that transport company first (as the Data Controller), or email us and we will help direct your request.
              </p>
            </section>

            <section className="space-y-2.5">
              <h2 className="text-lg font-bold text-[#101C36]">11. Children&apos;s Privacy &amp; Policy Updates</h2>
              <p>
                STOQWISE is a business-to-business logistics tool and is not intended for individuals under 18 years of age. We may update this Privacy Policy from time to time to reflect operational, technical, or legal changes. Whenever we issue a new version, we update the effective date and version number above and require authenticated users to review and accept the updated policy.
              </p>
            </section>

            <section className="pt-4 border-t border-[#DCE6FA] space-y-2">
              <h2 className="text-lg font-bold text-[#101C36]">12. Privacy Contact</h2>
              <p>To exercise your NDPA 2023 rights or ask questions about this Privacy Policy:</p>
              <div className="flex flex-col sm:flex-row gap-3 pt-1">
                <a
                  href="mailto:stoqwise@gmail.com"
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#EEF4FF] border border-[#C5D6F5] text-xs font-semibold text-[#101C36] hover:border-[#2457D6] transition-colors"
                >
                  <Mail className="w-4 h-4 text-[#2457D6]" />
                  <span>Privacy &amp; Deletion Requests: stoqwise@gmail.com</span>
                </a>
                <a
                  href="mailto:stoqgroups@gmail.com"
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#EEF4FF] border border-[#C5D6F5] text-xs font-semibold text-[#101C36] hover:border-[#2457D6] transition-colors"
                >
                  <Mail className="w-4 h-4 text-[#FF922E]" />
                  <span>General Enquiries: stoqgroups@gmail.com</span>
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
