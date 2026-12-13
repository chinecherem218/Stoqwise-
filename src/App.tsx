import React, { useState, useEffect } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { NotificationProvider } from './context/NotificationContext';
import { SyncProvider } from './context/SyncContext';
import { Navbar } from './components/Navbar';
import { Sidebar, NavTab } from './components/Sidebar';
import { DashboardView } from './components/DashboardView';
import { ConsignmentListView } from './components/ConsignmentListView';
import { StockkeeperDeskView } from './components/StockkeeperDeskView';
import { SearchFilterView } from './components/SearchFilterView';
import { CollectionsView } from './components/CollectionsView';
import { DamagedView } from './components/DamagedView';
import { DriversFleetView } from './components/DriversFleetView';
import { ReceiversView } from './components/ReceiversView';
import { ReportsView } from './components/ReportsView';
import { WorldSearchView } from './components/WorldSearchView';
import { ManagementView } from './components/ManagementView';
import { StorekeeperToolsView } from './components/StorekeeperToolsView';
import { AuthView } from './components/AuthView';
import { CustomerWaybillPortal } from './components/CustomerWaybillPortal';
import { ConsignmentRegistrationModal } from './components/ConsignmentRegistrationModal';
import { ConsignmentDetailModal } from './components/ConsignmentDetailModal';
import { CollectionModal } from './components/CollectionModal';
import { DamageReportModal } from './components/DamageReportModal';
import { WhatsAppMessageModal } from './components/WhatsAppMessageModal';
import { ScanWaybillLensModal } from './components/ScanWaybillLensModal';
import { NotificationsView } from './components/NotificationsView';
import { Footer } from './components/Footer';
import { TermsOfServiceView } from './components/TermsOfServiceView';
import { PrivacyPolicyView } from './components/PrivacyPolicyView';
import { PolicyUpdateModal } from './components/PolicyUpdateModal';
import { ModalPortal } from './components/ModalPortal';
import { SubscriptionView } from './components/SubscriptionView';
import { ReferralPortalView } from './components/ReferralPortalView';
import { AdminDashboardView } from './components/AdminDashboardView';
import { SmsCentreView } from './components/SmsCentreView';
import { GatewayApp } from './components/gateway/GatewayApp';
import { DownloadsPageView } from './components/AndroidDownloadsSection';
import { OfflineIndicator } from './hooks/usePWAInstall';
import { Consignment, CURRENT_POLICY_VERSIONS } from './types';
import {
  CONSIGNMENT_MODAL_OPEN_KEY,
  PORTAL_MODAL_OPEN_KEY,
  removeSessionKey,
} from './utils/formDraftStorage';

const MainLayout: React.FC = () => {
  const isOwnerAdminRoute =
    typeof window !== 'undefined' &&
    (window.location.pathname.toLowerCase() === '/admin' ||
      window.location.pathname.toLowerCase().startsWith('/admin/') ||
      window.location.hash.toLowerCase().startsWith('#/admin') ||
      window.location.hostname.toLowerCase().startsWith('admin.'));

  const { user, company, subscription, isLoading, logout } = useAuth();

  const [currentTab, setCurrentTab] = useState<NavTab>('dashboard');
  const [selectedBranchId, setSelectedBranchId] = useState<string>('all');
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  // Modals state (persisted across mobile camera / process-recreation reloads)
  const [isRegisterModalOpen, setIsRegisterModalOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.sessionStorage.getItem(CONSIGNMENT_MODAL_OPEN_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [isCustomerPortalOpen, setIsCustomerPortalOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.sessionStorage.getItem(PORTAL_MODAL_OPEN_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [selectedConsignment, setSelectedConsignment] = useState<Consignment | null>(null);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
  const [isCollectionModalOpen, setIsCollectionModalOpen] = useState(false);
  const [isDamageModalOpen, setIsDamageModalOpen] = useState(false);
  const [isWhatsAppModalOpen, setIsWhatsAppModalOpen] = useState(false);
  const [isScanWaybillOpen, setIsScanWaybillOpen] = useState(false);

  const [portalInitialCode, setPortalInitialCode] = useState<string>('');
  const [initialReferralCode, setInitialReferralCode] = useState<string>('');
  const [authInitialMode, setAuthInitialMode] = useState<'login' | 'register'>(() => {
    if (typeof window !== 'undefined') {
      const p = window.location.pathname.toLowerCase();
      const sp = new URLSearchParams(window.location.search);
      if (p === '/register' || p === '/register/' || sp.get('mode') === 'register' || sp.has('ref')) {
        return 'register';
      }
    }
    return 'login';
  });

  // Public Legal Documentation Viewing Mode (terms / privacy)
  const [activeLegalDoc, setActiveLegalDoc] = useState<'terms' | 'privacy' | null>(null);
  const [legalReturnToRegister, setLegalReturnToRegister] = useState(false);
  const [isDownloadsViewOpen, setIsDownloadsViewOpen] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const p = window.location.pathname.toLowerCase();
      return p === '/downloads' || p === '/downloads/';
    }
    return false;
  });

  // Policy Acceptance State for authenticated users
  const [policyCheckLoading, setPolicyCheckLoading] = useState(false);
  const [needsPolicyAcceptance, setNeedsPolicyAcceptance] = useState(false);
  const [pendingTerms, setPendingTerms] = useState(false);
  const [pendingPrivacy, setPendingPrivacy] = useState(false);
  const [currentTermsVersion, setCurrentTermsVersion] = useState<string>(CURRENT_POLICY_VERSIONS.terms_of_service);
  const [currentPrivacyVersion, setCurrentPrivacyVersion] = useState<string>(CURRENT_POLICY_VERSIONS.privacy_policy);

  // Check URL parameters and paths for direct public access
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const pathname = window.location.pathname.toLowerCase();
      const search = window.location.search;
      const params = new URLSearchParams(search);

      if (pathname === '/terms' || params.has('terms')) {
        setActiveLegalDoc('terms');
      } else if (pathname === '/privacy' || params.has('privacy')) {
        setActiveLegalDoc('privacy');
      } else if (pathname === '/downloads' || pathname === '/downloads/' || params.has('downloads')) {
        setIsDownloadsViewOpen(true);
      }

      const refFromUrl = (params.get('ref') || '').trim().toUpperCase();
      if (refFromUrl) {
        setInitialReferralCode(refFromUrl);
        setAuthInitialMode('register');
      }

      const isRegisterRoute =
        pathname === '/register' ||
        pathname === '/register/' ||
        params.get('mode') === 'register' ||
        params.has('ref');

      if (isRegisterRoute) {
        setAuthInitialMode('register');
      }

      const codeFromUrl = params.get('register') || params.get('company') || params.get('code');
      if (codeFromUrl && !isRegisterRoute) {
        setPortalInitialCode(codeFromUrl.toUpperCase());
        setIsCustomerPortalOpen(true);
      } else if (
        !isRegisterRoute &&
        (pathname === '/portal' ||
          pathname === '/portal/' ||
          params.has('portal') ||
          params.has('customer'))
      ) {
        setIsCustomerPortalOpen(true);
      }
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      if (isRegisterModalOpen) {
        window.sessionStorage.setItem(CONSIGNMENT_MODAL_OPEN_KEY, '1');
      } else {
        removeSessionKey(CONSIGNMENT_MODAL_OPEN_KEY);
      }
    } catch {
      // Ignore
    }
  }, [isRegisterModalOpen]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      if (isCustomerPortalOpen) {
        window.sessionStorage.setItem(PORTAL_MODAL_OPEN_KEY, '1');
      } else {
        removeSessionKey(PORTAL_MODAL_OPEN_KEY);
      }
    } catch {
      // Ignore
    }
  }, [isCustomerPortalOpen]);

  // Whenever an authenticated user is loaded, verify their policy acceptance status on the server
  useEffect(() => {
    if (!user || isOwnerAdminRoute) {
      setNeedsPolicyAcceptance(false);
      return;
    }

    let isMounted = true;
    const checkPolicies = async () => {
      setPolicyCheckLoading(true);
      try {
        const res = await fetch('/api/auth/policy-status', {
          headers: {
            'x-user-id': user.id,
            'x-company-id': user.companyId,
          },
        });
        if (res.status === 401 && isMounted) {
          logout();
          return;
        }
        if (res.ok && isMounted) {
          const ct = res.headers.get('content-type') || '';
          if (!ct.includes('application/json')) return;
          const data = await res.json();
          if (data.needsAcceptance) {
            setNeedsPolicyAcceptance(true);
            setPendingTerms(!!data.pendingTerms);
            setPendingPrivacy(!!data.pendingPrivacy);
            setCurrentTermsVersion(data.currentTermsVersion || CURRENT_POLICY_VERSIONS.terms_of_service);
            setCurrentPrivacyVersion(data.currentPrivacyVersion || CURRENT_POLICY_VERSIONS.privacy_policy);
          } else {
            setNeedsPolicyAcceptance(false);
          }
        }
      } catch (e) {
        console.error('Failed to verify policy status:', e);
      } finally {
        if (isMounted) setPolicyCheckLoading(false);
      }
    };

    checkPolicies();

    return () => {
      isMounted = false;
    };
  }, [user, isOwnerAdminRoute]);

  if (isOwnerAdminRoute) {
    return <AdminDashboardView />;
  }

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#F5F8FF] flex items-center justify-center">
        <div className="text-center space-y-3">
          <div className="relative w-10 h-10 mx-auto">
            <div className="w-10 h-10 rounded-full border-3 border-[#EEF4FF] border-t-[#2457D6] border-r-[#FF922E] animate-spin" />
          </div>
          <p className="text-[#101C36] text-sm font-bold tracking-tight">Loading STOQWISE...</p>
        </div>
      </div>
    );
  }

  const handleBackFromLegal = () => {
    setActiveLegalDoc(null);
    if (window.history && window.history.pushState) {
      if (legalReturnToRegister) {
        setAuthInitialMode('register');
        const savedRef = initialReferralCode || sessionStorage.getItem('stoqwise_reg_referral_code') || '';
        const targetUrl = savedRef ? `/register?ref=${encodeURIComponent(savedRef)}` : '/register';
        window.history.pushState({}, '', targetUrl);
      } else {
        window.history.pushState({}, '', '/');
      }
    }
    setLegalReturnToRegister(false);
  };

  // 1. Public Terms of Service View (No login required)
  if (activeLegalDoc === 'terms') {
    return <TermsOfServiceView onBack={handleBackFromLegal} />;
  }

  // 2. Public Privacy Policy View (No login required)
  if (activeLegalDoc === 'privacy') {
    return <PrivacyPolicyView onBack={handleBackFromLegal} />;
  }

  // 3. Public Android & PWA Downloads Page (No login required)
  if (isDownloadsViewOpen) {
    return (
      <>
        <DownloadsPageView
          onBack={() => {
            setIsDownloadsViewOpen(false);
            if (window.history && window.history.pushState) {
              window.history.pushState({}, '', '/');
            }
          }}
        />
        <OfflineIndicator />
      </>
    );
  }

  // Standalone Customer Waybill Portal (Accessible by public/customers without logging in)
  if (isCustomerPortalOpen && !user) {
    return (
      <CustomerWaybillPortal
        isStandalone={true}
        initialCompanyCode={portalInitialCode}
        onRegisterCompany={() => {
          setIsCustomerPortalOpen(false);
          setAuthInitialMode('register');
          if (window.history && window.history.pushState) {
            window.history.pushState({}, '', '/register');
          }
        }}
        onClose={() => {
          setIsCustomerPortalOpen(false);
          if (window.history && window.history.pushState) {
            window.history.pushState({}, '', '/');
          }
        }}
      />
    );
  }

  // Mandatory Authentication enforcement: If no user, show public homepage with login/registration
  if (!user) {
    return (
      <AuthView
        initialMode={authInitialMode}
        initialReferralCode={initialReferralCode}
        onOpenCustomerPortal={() => {
          setIsCustomerPortalOpen(true);
          if (window.history && window.history.pushState) {
            window.history.pushState({}, '', '/portal');
          }
        }}
        onNavigateToPolicy={(doc, fromRegister) => {
          setLegalReturnToRegister(!!fromRegister);
          setActiveLegalDoc(doc);
          if (window.history && window.history.pushState) {
            window.history.pushState({}, '', doc === 'terms' ? '/terms' : '/privacy');
          }
        }}
      />
    );
  }

  // Modal open helpers
  const handleInspectConsignment = (consignment: Consignment) => {
    setSelectedConsignment(consignment);
    setIsDetailModalOpen(true);
  };

  const handleOpenCollection = (consignment: Consignment) => {
    setSelectedConsignment(consignment);
    setIsCollectionModalOpen(true);
  };

  const handleOpenDamage = (consignment: Consignment) => {
    setSelectedConsignment(consignment);
    setIsDamageModalOpen(true);
  };

  const handleOpenWhatsApp = (consignment: Consignment) => {
    setSelectedConsignment(consignment);
    setIsWhatsAppModalOpen(true);
  };

  return (
    <div className="min-h-screen bg-[#F5F8FF] flex flex-col antialiased">
      {/* Top Navbar */}
      <Navbar
        onToggleMobileMenu={() => setIsMobileMenuOpen((prev) => !prev)}
        selectedBranchId={selectedBranchId}
        onSelectBranch={setSelectedBranchId}
        onOpenCustomerPortal={() => setIsCustomerPortalOpen(true)}
        isNotificationsActive={currentTab === 'notifications'}
        onOpenNotifications={() => {
          setCurrentTab('notifications');
          setIsMobileMenuOpen(false);
        }}
      />

      <div className="flex-1 flex min-w-0">
        {/* Responsive Sidebar */}
        <Sidebar
          currentTab={currentTab}
          onSelectTab={setCurrentTab}
          onOpenRegisterModal={() => setIsRegisterModalOpen(true)}
          onOpenScanWaybill={() => setIsScanWaybillOpen(true)}
          onOpenCustomerPortal={() => setIsCustomerPortalOpen(true)}
          isMobileOpen={isMobileMenuOpen}
          onCloseMobile={() => setIsMobileMenuOpen(false)}
        />

        {/* Main Content Area */}
        <main className="flex-1 min-w-0 flex flex-col overflow-x-hidden">
          <div className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
            {subscription && (subscription.isSuspended || subscription.isReadOnlyExpired || (subscription.effectiveStatus === 'trial' && subscription.daysRemaining <= 3)) && currentTab !== 'billing' && (
              <div
                className={`mb-5 rounded-2xl border px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs ${
                  subscription.isSuspended
                    ? 'bg-rose-50 border-rose-200 text-rose-900'
                    : subscription.isReadOnlyExpired
                    ? 'bg-[#FFF7ED] border-[#FDBA74] text-[#9A3412]'
                    : 'bg-[#EEF4FF] border-[#C5D6F5] text-[#101C36]'
                }`}
              >
                <div className="space-y-0.5">
                  <p className="font-bold text-xs sm:text-sm">
                    {subscription.isSuspended
                      ? 'Company Account Suspended'
                      : subscription.isReadOnlyExpired
                      ? `Read-Only Custody Mode — ${subscription.trialDays}-Day Free Trial / Pro Plan Expired`
                      : `${subscription.trialDays}-Day Free Trial Ending Soon (${subscription.daysRemaining} day(s) remaining)`}
                  </p>
                  <p className="opacity-90">
                    {subscription.isSuspended
                      ? subscription.suspendedReason || 'Operations are temporarily paused by STOQWISE administration.'
                      : subscription.isReadOnlyExpired
                      ? `Existing parcels remain preserved and can still be viewed and collected. Subscribe to STOQWISE Pro (from ₦${(subscription.renewalMonthlyPriceNgn ?? subscription.proPriceNgn ?? 5000).toLocaleString()}/month) for full access.`
                      : `Keep unlimited parcels, World Search, and Excel exports uninterrupted with STOQWISE Pro (₦${(subscription.renewalMonthlyPriceNgn ?? subscription.proPriceNgn ?? 5000).toLocaleString()}/month).`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCurrentTab('billing')}
                  className="px-4 py-2 rounded-xl bg-[#101C36] hover:bg-[#1B2F5A] text-white font-bold text-xs whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Open Billing
                </button>
              </div>
            )}

            <div key={currentTab} className="animate-stoq-fade">
            {currentTab === 'dashboard' && (
            <DashboardView
              onOpenRegister={() => setIsRegisterModalOpen(true)}
              onOpenScanWaybill={() => setIsScanWaybillOpen(true)}
              onSelectConsignment={handleInspectConsignment}
              onNavigateToTab={(tab) => setCurrentTab(tab)}
              selectedBranchId={selectedBranchId}
            />
          )}

          {currentTab === 'stockkeeper_desk' && (
            <StockkeeperDeskView
              onSelectConsignment={handleInspectConsignment}
              selectedBranchId={selectedBranchId}
              onOpenCustomerPortal={() => setIsCustomerPortalOpen(true)}
              onOpenWhatsApp={handleOpenWhatsApp}
              onOpenScanWaybill={() => setIsScanWaybillOpen(true)}
            />
          )}

          {currentTab === 'consignments' && (
            <ConsignmentListView
              onSelectConsignment={handleInspectConsignment}
              onOpenRegister={() => setIsRegisterModalOpen(true)}
              onOpenScanWaybill={() => setIsScanWaybillOpen(true)}
              selectedBranchId={selectedBranchId}
              onNavigateToBilling={() => setCurrentTab('billing')}
            />
          )}

          {currentTab === 'search' && (
            <SearchFilterView
              onSelectConsignment={handleInspectConsignment}
              onOpenScanWaybill={() => setIsScanWaybillOpen(true)}
            />
          )}

          {currentTab === 'collections' && (
            <CollectionsView
              onOpenCollection={handleOpenCollection}
              onSelectConsignment={handleInspectConsignment}
              onOpenWhatsApp={handleOpenWhatsApp}
            />
          )}

          {currentTab === 'storekeeper_tools' && <StorekeeperToolsView />}

          {currentTab === 'damaged' && (
            <DamagedView
              onSelectConsignment={handleInspectConsignment}
              onOpenDamageModal={handleOpenDamage}
            />
          )}

          {currentTab === 'drivers' && (
            <DriversFleetView onSelectConsignment={handleInspectConsignment} />
          )}

          {currentTab === 'receivers' && (
            <ReceiversView onSelectConsignment={handleInspectConsignment} />
          )}

          {currentTab === 'reports' && (
            <ReportsView onNavigateToBilling={() => setCurrentTab('billing')} />
          )}

          {currentTab === 'world_search' && (
            <WorldSearchView onNavigateToBilling={() => setCurrentTab('billing')} />
          )}

          {currentTab === 'billing' && <SubscriptionView />}

          {currentTab === 'referrals' && <ReferralPortalView />}

          {currentTab === 'sms_centre' && <SmsCentreView />}

          {currentTab === 'notifications' && <NotificationsView />}

              {currentTab === 'management' && <ManagementView />}
            </div>
          </div>

          <Footer className="mt-10" />
        </main>
      </div>

      {/* Global Modals */}
      <ConsignmentRegistrationModal
        isOpen={isRegisterModalOpen}
        onClose={() => setIsRegisterModalOpen(false)}
      />

      {isCustomerPortalOpen && (
        <ModalPortal closeOnEscape={false} onClose={() => setIsCustomerPortalOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[100] bg-slate-900/80 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-hidden"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-2xl h-[100dvh] sm:h-auto sm:max-h-[90dvh] min-h-0 overflow-y-auto overscroll-contain touch-pan-y rounded-none sm:rounded-3xl"
            >
              <CustomerWaybillPortal
                initialCompanyCode={company?.code || portalInitialCode || ''}
                onClose={() => setIsCustomerPortalOpen(false)}
              />
            </div>
          </div>
        </ModalPortal>
      )}

      <ConsignmentDetailModal
        consignment={selectedConsignment}
        isOpen={isDetailModalOpen}
        onClose={() => setIsDetailModalOpen(false)}
        onOpenCollection={handleOpenCollection}
        onOpenDamage={handleOpenDamage}
        onOpenWhatsApp={handleOpenWhatsApp}
      />

      <WhatsAppMessageModal
        consignment={selectedConsignment}
        isOpen={isWhatsAppModalOpen}
        onClose={() => setIsWhatsAppModalOpen(false)}
      />

      <CollectionModal
        consignment={selectedConsignment}
        isOpen={isCollectionModalOpen}
        onClose={() => setIsCollectionModalOpen(false)}
      />

      <DamageReportModal
        consignment={selectedConsignment}
        isOpen={isDamageModalOpen}
        onClose={() => setIsDamageModalOpen(false)}
      />

      <ScanWaybillLensModal
        isOpen={isScanWaybillOpen}
        onClose={() => setIsScanWaybillOpen(false)}
        onOpenConsignment={handleInspectConsignment}
      />

      {/* Mandatory Policy Acceptance Modal for Existing Users / Updated Policies */}
      {needsPolicyAcceptance && user && (
        <PolicyUpdateModal
          pendingTerms={pendingTerms}
          pendingPrivacy={pendingPrivacy}
          currentTermsVersion={currentTermsVersion}
          currentPrivacyVersion={currentPrivacyVersion}
          userId={user.id}
          companyId={user.companyId}
          onAcceptSuccess={() => {
            setNeedsPolicyAcceptance(false);
            setPendingTerms(false);
            setPendingPrivacy(false);
          }}
          onDecline={() => {
            logout();
          }}
          onViewDocument={(doc) => setActiveLegalDoc(doc)}
        />
      )}
      <OfflineIndicator />
    </div>
  );
};

export default function App() {
  const isGatewayRoute =
    typeof window !== 'undefined' &&
    (window.location.pathname.toLowerCase() === '/gateway' ||
      window.location.pathname.toLowerCase().startsWith('/gateway/'));

  if (isGatewayRoute) {
    return <GatewayApp />;
  }

  return (
    <AuthProvider>
      <NotificationProvider>
        <SyncProvider>
          <MainLayout />
        </SyncProvider>
      </NotificationProvider>
    </AuthProvider>
  );
}
