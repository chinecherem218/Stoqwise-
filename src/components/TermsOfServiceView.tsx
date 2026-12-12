import React, { useEffect } from 'react';
import { Shield, ArrowLeft, Mail, Clock } from 'lucide-react';
import { Footer } from './Footer';
import { CURRENT_POLICY_VERSIONS } from '../types';

interface LegalDocProps {
  onBack?: () => void;
}

export const TermsOfServiceView: React.FC<LegalDocProps> = ({ onBack }) => {
  useEffect(() => {
    const prevTitle = document.title;
    document.title = 'Terms of Service – STOQWISE Transport Network';

    const canonicalEl = document.querySelector('link[rel="canonical"]');
    const prevCanonical = canonicalEl?.getAttribute('href') || 'https://stoqwise.ai.studio/';
    if (canonicalEl) {
      canonicalEl.setAttribute('href', 'https://stoqwise.ai.studio/terms');
    }

    const descEl = document.querySelector('meta[name="description"]');
    const prevDesc = descEl?.getAttribute('content') || '';
    if (descEl) {
      descEl.setAttribute(
        'content',
        'Review the STOQWISE Terms of Service governing transport company accounts, free trials, STOQWISE Pro Monthly & Annual subscriptions, referral commissions, and parcel management.'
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
              Legal Documentation
            </span>
          </div>

          <span className="font-mono text-xs font-semibold text-[#2457D6] tabular-nums">
            Version {CURRENT_POLICY_VERSIONS.terms_of_service}
          </span>
        </div>
      </header>

      {/* Deep Navy Document Header */}
      <div className="bg-stoq-navy-mesh text-white border-b border-white/10 py-10 sm:py-12 px-4 sm:px-6 relative overflow-hidden">
        <div className="max-w-4xl mx-auto space-y-3 relative z-10">
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#FF922E]">
            <Shield className="w-3.5 h-3.5" />
            <span>Binding Service Agreement</span>
          </div>
          <h1 className="text-2xl sm:text-4xl font-bold tracking-tight text-white">Terms of Service</h1>
          <p className="text-sm sm:text-base text-[#DCE6FA] max-w-2xl leading-relaxed">
            Please read these Terms of Service carefully before registering a transport company, verifying an account, subscribing to STOQWISE Pro, participating in the referral program, or using STOQWISE.
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-2 text-xs text-[#C5D6F5]">
            <span className="flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-[#FF922E]" />
              <strong className="text-white">Effective Date:</strong> November 29, 2026
            </span>
            <span className="text-white/30">·</span>
            <span><strong className="text-white">Jurisdiction:</strong> Federal Republic of Nigeria</span>
            <span className="text-white/30">·</span>
            <span className="font-mono text-[#C5D6F5]">https://stoqwise.ai.studio/terms</span>
          </div>
        </div>
      </div>

      {/* Main Legal Content */}
      <main className="flex-1 max-w-4xl mx-auto w-full px-4 sm:px-6 py-8 sm:py-10">
        <div className="bg-white rounded-3xl p-6 sm:p-10 shadow-sm border border-[#DCE6FA] space-y-8 text-sm sm:text-base leading-relaxed text-[#2D3B55]">
          <section className="space-y-3 pb-6 border-b border-[#DCE6FA]">
            <h2 className="text-xl font-bold text-[#101C36]">1. Acceptance of Terms</h2>
            <p>
              These Terms of Service (&ldquo;<strong>Terms</strong>&rdquo;) form a legally binding agreement between you (as an authorized transport company owner, administrator, manager, storekeeper, clerk, auditor, referral partner, or customer, hereinafter &ldquo;<strong>User</strong>&rdquo;, &ldquo;<strong>You</strong>&rdquo;, or &ldquo;<strong>Company</strong>&rdquo;) and STOQWISE (&ldquo;<strong>STOQWISE</strong>&rdquo;, &ldquo;<strong>We</strong>&rdquo;, &ldquo;<strong>Us</strong>&rdquo;, or &ldquo;<strong>Our</strong>&rdquo;).
            </p>
            <p>
              By creating a company account, verifying your email address, signing in, submitting waybills, or using any STOQWISE feature, you confirm that you have read, understood, and agree to be bound by these Terms and our Privacy Policy. If you do not agree, you must not use the service.
            </p>
          </section>

          <section className="space-y-3 pb-6 border-b border-[#DCE6FA]">
            <h2 className="text-xl font-bold text-[#101C36]">2. STOQWISE Parcel and Waybill Management Services</h2>
            <p>
              STOQWISE is a parcel, consignment, and storekeeping management platform built for Nigerian transport companies and station storekeepers across all 36 states and the FCT. Available features include:
            </p>
            <ul className="list-disc pl-6 space-y-2 text-[#2D3B55]">
              <li>Transport company account management, multi-branch terminal setup, and role-based staff accounts.</li>
              <li>Consignment registration generating unique 6-character alphanumeric waybill codes (while preserving existing legacy waybill codes).</li>
              <li>Storekeeper parcel intake verification, storage shelf assignment, damage reporting, missing parcel tracking, and parcel collection recording.</li>
              <li>Fleet driver and vehicle manifests, operational reports, and Excel spreadsheet exports (available on active free trials and active STOQWISE Pro subscriptions).</li>
              <li><strong>World Search:</strong> Exact, complete waybill code lookup enabling authorized operators on active trials or Pro plans to identify incoming parcels across participating carriers.</li>
              <li><strong>Customer Self-Service Portal:</strong> Unauthenticated pre-registration of waybills for active participating companies prior to station drop-off.</li>
            </ul>
          </section>

          <section className="space-y-3 pb-6 border-b border-[#DCE6FA]">
            <h2 className="text-xl font-bold text-[#101C36]">3. Account Registration, Email Verification, and Acceptable Use</h2>
            <p>
              <strong>3.1 Email Verification &amp; Referrer Usernames:</strong> Company registration and account email ownership require verification through Firebase Authentication before access is granted. A unique STOQWISE username is requested separately only when an already-registered user applies to join the optional Referral Partner Program.
            </p>
            <p>
              <strong>3.2 Account Accuracy &amp; Security:</strong> You warrant that all company details, contact phone numbers, staff names, and credentials submitted are accurate. You are responsible for safeguarding your login credentials and for all actions taken under your account.
            </p>
            <p>
              <strong>3.3 Prohibited Activities:</strong> You agree not to register unlawful, hazardous, stolen, or contraband cargo; forge waybill records or parcel counts; attempt to access another company&rsquo;s isolated records; misuse World Search for bulk scraping or unauthorized surveillance; submit fabricated payment screenshots; or interfere with system stability or security.
            </p>
          </section>

          {/* Subscription Model, Payment & Expiry */}
          <section className="space-y-3 bg-[#EEF4FF] p-6 rounded-2xl border border-[#C5D6F5]">
            <h2 className="text-xl font-bold text-[#101C36]">4. Free Trial, STOQWISE Pro Plans, Payments, and Renewal</h2>
            <p className="text-[#2D3B55]">
              <strong>4.1 Unrestricted Free Trial:</strong> Newly registered companies receive a free trial for the platform-configured duration (14 days unless updated by platform administration prior to registration) starting immediately upon completing company registration. During the free trial, the company receives unrestricted access to all STOQWISE features, including unlimited parcel registrations, World Search, branches, staff accounts, custom company details, and Excel export.
            </p>
            <p className="text-[#2D3B55]">
              <strong>4.2 STOQWISE Pro Plans (Monthly &amp; Annual):</strong> After the free trial ends, continued full access requires an active <strong>STOQWISE Pro</strong> subscription under either the <strong>Monthly</strong> plan (30 days of service per approved payment, priced at ₦5,000 unless otherwise configured for your company&rsquo;s pricing tier) or the <strong>Annual</strong> plan (365 days of service per approved payment, priced at ₦50,000 unless otherwise configured). The exact active renewal prices for your company are always displayed on your Subscription &amp; Billing page.
            </p>
            <p className="text-[#2D3B55]">
              <strong>4.3 Pricing Updates:</strong> When STOQWISE updates standard Monthly or Annual subscription pricing, platform administration specifies whether the update applies solely to new company subscriptions (preserving locked renewal rates for existing companies) or takes effect for existing customers at their next renewal. Pricing changes never shorten or alter an already-active paid subscription cycle.
            </p>
            <p className="text-[#2D3B55]">
              <strong>4.4 Manual Payment and Owner Verification:</strong> Companies subscribe or renew by transferring the selected Monthly or Annual plan amount to the official STOQWISE receiving bank account displayed on the Subscription &amp; Billing page and uploading transfer receipt evidence. Payment submissions remain in <em>Pending Review</em> status until manually verified and approved by the STOQWISE platform owner, or recorded directly by administration for verified off-platform payments.
            </p>
            <p className="text-[#2D3B55]">
              <strong>4.5 Expiry and Record Preservation:</strong> If your free trial or STOQWISE Pro subscription expires without an approved renewal, your existing company data, consignments, waybill codes, and collection logs are <strong>not deleted</strong>. Expired accounts retain view access to existing records and may continue recording parcel collections/releases for goods already in custody, while creating new consignments, editing or deleting parcels, Excel exports, World Search, and staff/branch modifications remain locked until STOQWISE Pro is renewed.
            </p>
          </section>

          {/* Referral Program */}
          <section className="space-y-3 pb-6 border-b border-[#DCE6FA]">
            <h2 className="text-xl font-bold text-[#101C36]">5. Referral Partner Program and Commission Rules</h2>
            <p>
              <strong>5.1 Eligibility &amp; Approval:</strong> Participation in the STOQWISE Referral Program is optional. To apply, you must hold an existing registered STOQWISE account, choose a unique STOQWISE username, submit accurate legal name, telephone, and bank payout details, and accept referral terms. Applications remain pending until reviewed and approved by the STOQWISE platform owner, at which point a unique referral code and invitation link are issued.
            </p>
            <p>
              <strong>5.2 Eligible Commissions (Initial &amp; Renewals):</strong> Approved referrers earn the active configured commission percentage (initially <strong>30%</strong>) on each eligible, owner-approved Monthly or Annual STOQWISE Pro subscription payment made by companies that registered using their referral code — including both the referred company&rsquo;s first approved payment and subsequent renewals. Pending, rejected, or free-trial registrations without approved payments do not generate commissions.
            </p>
            <p>
              <strong>5.3 Commission Payouts:</strong> Earned commissions start in <em>Not Paid</em> status and are disbursed manually by STOQWISE outside the software platform to the bank account provided by the referrer. Payout status updates to <em>Paid</em> once settled and recorded by the platform owner.
            </p>
            <p>
              <strong>5.4 Future Commission Rate Changes:</strong> The STOQWISE platform owner reserves the right to adjust the referral commission percentage for <strong>future</strong> approved subscription payments. Any change to the commission rate applies strictly going forward and never modifies commissions already earned or paid on previously approved subscription payments.
            </p>
          </section>

          <section className="space-y-3 pb-6 border-b border-[#DCE6FA]">
            <h2 className="text-xl font-bold text-[#101C36]">6. Account Suspension and Termination</h2>
            <p>
              <strong>6.1 Platform Suspension:</strong> STOQWISE reserves the right to suspend or restrict a company account or revoke referral partner privileges in the event of fraudulent payment evidence, abuse of referral mechanics, prohibited cargo activity, security abuse, or breach of these Terms. Suspended company accounts are blocked from operational workflows until reactivated by platform administration.
            </p>
            <p>
              <strong>6.2 Company Staff Termination:</strong> Company owners/administrators may deactivate or delete staff accounts within their company at any time. Deleting a staff member immediately revokes their access while preserving historical consignment and audit logs for accountability.
            </p>
          </section>

          <section className="space-y-3 pb-6 border-b border-[#DCE6FA]">
            <h2 className="text-xl font-bold text-[#101C36]">7. Data Ownership and Retention</h2>
            <p>
              Companies retain ownership of their business profile, customer manifest data, and consignment records. STOQWISE retains operational records, payment histories, commission ledgers, policy acceptance logs, and retired waybill codes as necessary to operate the network, prevent duplicate waybill codes, resolve disputes, and maintain accounting integrity.
            </p>
          </section>

          <section className="space-y-3 pb-6 border-b border-[#DCE6FA]">
            <h2 className="text-xl font-bold text-[#101C36]">8. Limitations of Liability and Physical Cargo Disclaimer</h2>
            <p>
              <strong>8.1 Software Provided &ldquo;As Is&rdquo;:</strong> STOQWISE is provided on an &ldquo;AS IS&rdquo; and &ldquo;AS AVAILABLE&rdquo; basis without warranties of uninterrupted availability.
            </p>
            <p>
              <strong>8.2 No Custody of Physical Goods:</strong> STOQWISE is solely a software platform and does not physically handle, transport, store, inspect, or insure parcels or vehicles. Transport companies, drivers, and consignors remain solely responsible for physical cargo safety, transit insurance, roadworthiness, and delivery fulfillment.
            </p>
            <p>
              <strong>8.3 Liability Cap:</strong> To the fullest extent permitted by applicable Nigerian law, STOQWISE shall not be liable for indirect, incidental, consequential, or commercial losses, transit losses, road delays, or cargo damage, and total aggregate liability arising from subscription use shall not exceed the subscription fees actually paid by your company to STOQWISE in the preceding three (3) months.
            </p>
          </section>

          <section className="space-y-3 pb-6 border-b border-[#DCE6FA]">
            <h2 className="text-xl font-bold text-[#101C36]">9. Governing Law and Policy Updates</h2>
            <p>
              These Terms are governed by the laws of the Federal Republic of Nigeria. When STOQWISE makes material updates to these Terms or our Privacy Policy, the document version is incremented and active users are required to review and explicitly accept the updated version before continuing into protected dashboard areas.
            </p>
          </section>

          {/* Official Contact Section */}
          <section className="space-y-3 bg-[#EEF4FF] p-6 rounded-2xl border border-[#C5D6F5]">
            <h2 className="text-lg font-bold text-[#101C36]">10. Official Contacts and Enquiries</h2>
            <p className="text-xs sm:text-sm text-[#2D3B55]">
              For subscription support, payment verification questions, referral enquiries, or legal notices, contact STOQWISE directly:
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 text-xs">
              <div className="p-3.5 bg-white rounded-xl border border-[#DCE6FA]">
                <span className="font-bold text-[#5C6F91] uppercase tracking-wider block mb-1">General &amp; Commercial Enquiries</span>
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
