import React, { useEffect } from 'react';
import { Lock, ArrowLeft, Mail, Clock } from 'lucide-react';
import { Footer } from './Footer';
import { CURRENT_POLICY_VERSIONS } from '../types';

interface LegalDocProps {
  onBack?: () => void;
}

export const PrivacyPolicyView: React.FC<LegalDocProps> = ({ onBack }) => {
  useEffect(() => {
    const prevTitle = document.title;
    document.title = 'Privacy Policy – STOQWISE Transport Network';

    const canonicalEl = document.querySelector('link[rel="canonical"]');
    const prevCanonical = canonicalEl?.getAttribute('href') || 'https://stoqwise.ai.studio/';
    if (canonicalEl) {
      canonicalEl.setAttribute('href', 'https://stoqwise.ai.studio/privacy');
    }

    const descEl = document.querySelector('meta[name="description"]');
    const prevDesc = descEl?.getAttribute('content') || '';
    if (descEl) {
      descEl.setAttribute(
        'content',
        'Read the STOQWISE Privacy Policy describing what account, parcel, payment proof, and referral payout data we collect, how it is protected, and your rights.'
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
      {/* Top Navigation Bar */}
      <header className="bg-white/95 backdrop-blur-sm border-b border-[#DCE6FA] sticky top-0 z-30">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-15 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-[#EEF4FF] hover:bg-[#DCE6FA] text-[#101C36] border border-[#C5D6F5] transition-colors cursor-pointer"
                title="Return"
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
              Privacy Documentation
            </span>
          </div>

          <span className="font-mono text-xs font-semibold text-[#2457D6] tabular-nums">
            Version {CURRENT_POLICY_VERSIONS.privacy_policy}
          </span>
        </div>
      </header>

      {/* Deep Navy Header */}
      <div className="bg-stoq-navy-mesh text-white border-b border-white/10 py-10 sm:py-12 px-4 sm:px-6 relative overflow-hidden">
        <div className="max-w-4xl mx-auto space-y-3 relative z-10">
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-300">
            <Lock className="w-3.5 h-3.5" />
            <span>Data Handling &amp; Protection Policy</span>
          </div>
          <h1 className="text-2xl sm:text-4xl font-bold tracking-tight text-white">Privacy Policy</h1>
          <p className="text-sm sm:text-base text-[#DCE6FA] max-w-2xl leading-relaxed">
            This Privacy Policy explains clearly what information STOQWISE collects, how it is used, stored, and protected, who can access it, and how you can contact us regarding your data.
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-2 text-xs text-[#C5D6F5]">
            <span className="flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-[#FF922E]" />
              <strong className="text-white">Effective Date:</strong> November 29, 2026
            </span>
            <span className="text-white/30">·</span>
            <span><strong className="text-white">Platform:</strong> STOQWISE Transport Network</span>
            <span className="text-white/30">·</span>
            <span className="font-mono text-[#C5D6F5]">https://stoqwise.ai.studio/privacy</span>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <main className="flex-1 max-w-4xl mx-auto w-full px-4 sm:px-6 py-8 sm:py-10">
        <div className="bg-white rounded-3xl p-6 sm:p-10 shadow-sm border border-[#DCE6FA] space-y-8 text-sm sm:text-base leading-relaxed text-[#2D3B55]">
          <section className="space-y-3 pb-6 border-b border-[#DCE6FA]">
            <h2 className="text-xl font-bold text-[#101C36]">1. Scope</h2>
            <p>
              This Privacy Policy applies to transport company owners, staff users, referral partners, and parcel senders or receivers whose details are entered into STOQWISE through our web application, customer waybill portal, subscription billing workflows, and email verification system.
            </p>
          </section>

          <section className="space-y-3 pb-6 border-b border-[#DCE6FA]">
            <h2 className="text-xl font-bold text-[#101C36]">2. Information STOQWISE Collects</h2>
            <p>
              We collect only the information submitted directly by users or generated by system operations to provide STOQWISE services:
            </p>

            <div className="space-y-4 pt-2">
              <div className="p-4 sm:p-5 rounded-2xl bg-[#EEF4FF]/70 border border-[#C5D6F5]">
                <h3 className="font-bold text-[#101C36] text-sm mb-1">A. Company &amp; Account Information</h3>
                <p className="text-xs sm:text-sm text-[#2D3B55]">
                  Company name, permanent company code (e.g., CG-NG), state, terminal address, business contact email, business contact phone, branch details, staff full names, login email addresses, assigned roles, permissions, and salted cryptographic password hashes.
                </p>
              </div>

              <div className="p-4 sm:p-5 rounded-2xl bg-[#EEF4FF]/70 border border-[#C5D6F5]">
                <h3 className="font-bold text-[#101C36] text-sm mb-1">B. Email Addresses &amp; Firebase Email Verification Data</h3>
                <p className="text-xs sm:text-sm text-[#2D3B55]">
                  Email addresses submitted during company registration, password recovery, staff onboarding, or email updates. Account registration and password recovery verify email ownership through Firebase Authentication identity tokens confirming verified email status.
                </p>
              </div>

              <div className="p-4 sm:p-5 rounded-2xl bg-[#EEF4FF]/70 border border-[#C5D6F5]">
                <h3 className="font-bold text-[#101C36] text-sm mb-1">C. Parcel, Sender, Receiver, Fleet &amp; Waybill Information</h3>
                <p className="text-xs sm:text-sm text-[#2D3B55]">
                  Waybill codes, sender names and phone numbers, receiver names and phone numbers, origin and destination locations, cargo descriptions, parcel counts, storage locations, driver names and phone numbers, vehicle plate numbers, parcel and damage photos, collection logs, and missing parcel reports.
                </p>
              </div>

              <div className="p-4 sm:p-5 rounded-2xl bg-[#EEF4FF]/70 border border-[#C5D6F5]">
                <h3 className="font-bold text-[#101C36] text-sm mb-1">D. Subscription Payment Evidence &amp; Billing Records</h3>
                <p className="text-xs sm:text-sm text-[#2D3B55]">
                  When submitting payment or receiving owner-recorded activation for STOQWISE Pro (Monthly or Annual plan), we store the selected billing cycle, duration, uploaded transfer screenshot image (or manual payment marker), transfer reference, notes, receiving bank details displayed at submission, company identifier, and verification status (pending, approved, or rejected).
                </p>
              </div>

              <div className="p-4 sm:p-5 rounded-2xl bg-[#EEF4FF]/70 border border-[#C5D6F5]">
                <h3 className="font-bold text-[#101C36] text-sm mb-1">E. Referral Registration &amp; Payout Information</h3>
                <p className="text-xs sm:text-sm text-[#2D3B55]">
                  When a user applies to join the Referral Program, we collect their unique STOQWISE username, full legal name, telephone number, bank name, bank account name, bank account number, terms acceptance timestamp, generated referral code, referred company records, earned commission amounts, and manual payout status/date/reference.
                </p>
              </div>

              <div className="p-4 sm:p-5 rounded-2xl bg-[#EEF4FF]/70 border border-[#C5D6F5]">
                <h3 className="font-bold text-[#101C36] text-sm mb-1">F. Notifications, Audit Logs &amp; Policy Acceptance Records</h3>
                <p className="text-xs sm:text-sm text-[#2D3B55]">
                  Company operational audit trails, World Search logs, platform owner administrative change logs, in-app platform announcements with per-user read timestamps, and legal policy acceptance records capturing user ID, company ID, document type, document version, acceptance timestamp, IP address, and browser user agent.
                </p>
              </div>
            </div>
          </section>

          <section className="space-y-3 pb-6 border-b border-[#DCE6FA]">
            <h2 className="text-xl font-bold text-[#101C36]">3. How We Use Information</h2>
            <ul className="list-disc pl-6 space-y-2 text-[#2D3B55]">
              <li>To verify user email addresses via Firebase Authentication and authenticate authorized access to company dashboards.</li>
              <li>To register, store, dispatch, export, and record collection of parcels and waybills.</li>
              <li>To enable exact waybill identification across participating carriers via World Search.</li>
              <li>To manage dynamic free trials, manually verify Monthly or Annual STOQWISE Pro transfer receipts, and maintain active billing cycles.</li>
              <li>To deliver platform-wide or company-specific operational announcements via the in-app notification bell and track read status.</li>
              <li>To review referral applications, attribute referred company sign-ups, calculate referral commissions on approved payments, and track manual commission payouts.</li>
              <li>To preserve audit trails and legal policy acceptance history.</li>
            </ul>
          </section>

          <section className="space-y-3 pb-6 border-b border-[#DCE6FA]">
            <h2 className="text-xl font-bold text-[#101C36]">4. Who Can Access Information &amp; Referral Bank Privacy</h2>
            <p>
              STOQWISE does not sell or rent user or company information to advertisers or third-party data brokers. Access to stored information follows these rules:
            </p>
            <ul className="list-disc pl-6 space-y-2 text-[#2D3B55]">
              <li><strong>Company Isolation:</strong> Company dashboards, staff lists, consignment lists, exports, and company-targeted announcements are scoped by company ID on the server so one transport company cannot view or modify another company&rsquo;s private records or private messages.</li>
              <li><strong>World Search (Cross-Company Identification):</strong> Searching an exact, complete waybill code retrieves limited parcel identification details (originating company name and code, sender name and phone, receiver name and phone, cargo description, counts, origin/destination, status, and photos) to help station storekeepers identify incoming freight.</li>
              <li><strong>Platform Owner Administration:</strong> Authorized STOQWISE platform owner administrators access platform analytics, company subscription status, submitted payment screenshots, referral applications, and commission ledgers through a private server-authenticated control room to verify payments, manage trials/pricing, send announcements, and settle referral payouts.</li>
              <li><strong>Protection of Referral Payout Details:</strong> Referral bank account numbers, bank names, account names, and referrer contact phone numbers are restricted strictly to the referrer themselves and authorized STOQWISE platform owner administrators for commission management and payout verification. They are never shared with referred companies or other STOQWISE users.</li>
            </ul>
          </section>

          <section className="space-y-3 pb-6 border-b border-[#DCE6FA]">
            <h2 className="text-xl font-bold text-[#101C36]">5. How Information Is Stored and Protected</h2>
            <p>
              STOQWISE implements the following technical safeguards in the application:
            </p>
            <ul className="list-disc pl-6 space-y-2 text-[#2D3B55]">
              <li><strong>Password Hashing:</strong> User passwords and platform owner admin passwords are stored as salted cryptographic hashes generated with Node&rsquo;s <span className="font-mono text-xs bg-[#EEF4FF] px-1.5 py-0.5 rounded">scrypt</span> key derivation function and per-account random salts; plaintext passwords are never saved.</li>
              <li><strong>Admin Session Hashing:</strong> Owner admin session tokens are stored as SHA-256 hashes on the server and kept only in active page memory on the client rather than browser local storage.</li>
              <li><strong>Relational Database &amp; Parameterized Queries:</strong> Application records are stored in a managed PostgreSQL database accessed via parameterized Drizzle ORM queries, with server-side middleware enforcing company ownership, subscription status, and admin authorization.</li>
              <li><strong>Transport Security:</strong> Connections to the live web application over <span className="font-mono text-xs">https://</span> use TLS transport security provided by the hosting platform.</li>
            </ul>
            <p className="text-xs sm:text-sm text-[#5C6F91]">
              Note: STOQWISE does not claim third-party security certifications (such as ISO 27001 or SOC 2) or client-side end-to-end database field encryption beyond the server-side password, token hashing, access controls, and TLS protections described above.
            </p>
          </section>

          <section className="space-y-3 pb-6 border-b border-[#DCE6FA]">
            <h2 className="text-xl font-bold text-[#101C36]">6. Data Retention and Deletion</h2>
            <ul className="list-disc pl-6 space-y-2 text-[#2D3B55]">
              <li><strong>Preservation on Trial or Subscription Expiry:</strong> Existing company profiles, parcel consignments, and waybill records remain stored after trial or STOQWISE Pro expiry so companies can continue viewing records and recording parcel collections.</li>
              <li><strong>Deleted Staff Accounts:</strong> Removing an employee immediately revokes their account access while historical parcel manifests and audit log entries remain retained for operational and financial accountability.</li>
              <li><strong>Deleted Consignments &amp; Code Registry:</strong> When a consignment is deleted by an authorized company user during an active trial or Pro plan, its waybill code is retained in the deleted-code registry so the same code is never reissued to another parcel.</li>
              <li><strong>Manual Deletion Requests:</strong> Because STOQWISE preserves business manifests, payment logs, and policy acceptance records rather than running automatic background erasure schedules, requests to review, correct, or delete personal or company account data may be submitted directly to our support contacts below.</li>
            </ul>
          </section>

          <section className="space-y-3 pb-6 border-b border-[#DCE6FA]">
            <h2 className="text-xl font-bold text-[#101C36]">7. Your Rights and Policy Updates</h2>
            <p>
              You may request access to, correction of, or assistance regarding your account or personal information stored on STOQWISE by contacting us using the email addresses below. Company users can also update their STOQWISE username, verified email address, and company profile directly inside Management settings while active, and export parcel records to Excel during an active trial or Pro subscription.
            </p>
            <p>
              When material changes are made to this Privacy Policy, the version number is updated and signed-in users are prompted to review and accept the new version before continuing to use protected features.
            </p>
          </section>

          {/* Contact Details */}
          <section className="space-y-3 bg-[#EEF4FF] p-6 rounded-2xl border border-[#C5D6F5]">
            <h2 className="text-lg font-bold text-[#101C36]">8. Contact STOQWISE About Your Information</h2>
            <p className="text-xs sm:text-sm text-[#2D3B55]">
              To ask questions about your privacy, request corrections, or submit data enquiries, please contact our designated desks:
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 text-xs">
              <div className="p-3.5 bg-white rounded-xl border border-[#DCE6FA]">
                <span className="font-bold text-[#5C6F91] uppercase tracking-wider block mb-1">General Enquiries</span>
                <a href="mailto:stoqgroups@gmail.com" className="text-[#2457D6] font-semibold hover:underline flex items-center gap-1.5">
                  <Mail className="w-4 h-4 text-[#2457D6]" />
                  <span>stoqgroups@gmail.com</span>
                </a>
              </div>
              <div className="p-3.5 bg-white rounded-xl border border-[#DCE6FA]">
                <span className="font-bold text-[#5C6F91] uppercase tracking-wider block mb-1">Complaints &amp; Customer Support</span>
                <a href="mailto:stoqwise@gmail.com" className="text-rose-600 font-semibold hover:underline flex items-center gap-1.5">
                  <Mail className="w-4 h-4 text-rose-500" />
                  <span>stoqwise@gmail.com</span>
                </a>
              </div>
            </div>
          </section>
        </div>
      </main>

      <Footer />
    </div>
  );
};
