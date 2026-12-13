import React from 'react';
import { useAuth } from '../context/AuthContext';
import {
  LayoutDashboard,
  Package,
  Plus,
  Search,
  CheckCircle2,
  AlertTriangle,
  Truck,
  Users2,
  BarChart3,
  Globe,
  Settings,
  X,
  Layers,
  Link2,
  CreditCard,
  Award,
  MessageSquareText,
  ScanSearch,
} from 'lucide-react';

export type NavTab =
  | 'dashboard'
  | 'stockkeeper_desk'
  | 'consignments'
  | 'search'
  | 'collections'
  | 'damaged'
  | 'storekeeper_tools'
  | 'drivers'
  | 'receivers'
  | 'reports'
  | 'world_search'
  | 'billing'
  | 'referrals'
  | 'sms_centre'
  | 'notifications'
  | 'management';

interface SidebarProps {
  currentTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  onOpenRegisterModal: () => void;
  onOpenScanWaybill?: () => void;
  onOpenCustomerPortal?: () => void;
  isMobileOpen: boolean;
  onCloseMobile: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  currentTab,
  onSelectTab,
  onOpenRegisterModal,
  onOpenScanWaybill,
  onOpenCustomerPortal,
  isMobileOpen,
  onCloseMobile,
}) => {
  const { user, company } = useAuth();
  const isAdminOrManager = user?.role === 'admin' || user?.role === 'manager';
  const canRegister = user?.permissions.canRegister;

  const primaryNav = [
    { id: 'dashboard' as NavTab, label: 'Dashboard', icon: LayoutDashboard },
    { id: 'stockkeeper_desk' as NavTab, label: 'Storekeeper Desk', icon: Layers },
    { id: 'consignments' as NavTab, label: 'Consignments', icon: Package },
    { id: 'search' as NavTab, label: 'Search & Track', icon: Search },
    { id: 'collections' as NavTab, label: 'Collections', icon: CheckCircle2 },
    { id: 'storekeeper_tools' as NavTab, label: 'Storekeeper Tools', icon: Layers },
    { id: 'damaged' as NavTab, label: 'Damaged Parcels', icon: AlertTriangle },
  ];

  const networkNav = [
    { id: 'drivers' as NavTab, label: 'Drivers & Fleet', icon: Truck },
    { id: 'receivers' as NavTab, label: 'Receivers History', icon: Users2 },
    { id: 'sms_centre' as NavTab, label: 'SMS Centre', icon: MessageSquareText },
    { id: 'reports' as NavTab, label: 'Reports & Analytics', icon: BarChart3 },
    { id: 'world_search' as NavTab, label: 'World Search', icon: Globe },
    { id: 'billing' as NavTab, label: 'Subscription & Billing', icon: CreditCard },
    { id: 'referrals' as NavTab, label: 'Referral Program', icon: Award },
  ];

  if (isAdminOrManager || user?.permissions.canManageSettings) {
    networkNav.push({
      id: 'management' as NavTab,
      label: 'Company & Organisation',
      icon: Settings,
    });
  }

  const handleTabClick = (tab: NavTab) => {
    onSelectTab(tab);
    onCloseMobile();
  };

  const handleRegisterClick = () => {
    onOpenRegisterModal();
    onCloseMobile();
  };

  const renderNavItem = (item: { id: NavTab; label: string; icon: any }) => {
    const Icon = item.icon;
    const isActive = currentTab === item.id;
    return (
      <button
        key={item.id}
        onClick={() => handleTabClick(item.id)}
        className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-[13px] transition-all duration-150 cursor-pointer ${
          isActive
            ? 'bg-gradient-to-r from-[#2457D6] to-[#1C47BA] text-white font-semibold shadow-sm'
            : 'text-slate-300 font-medium hover:text-white hover:bg-white/[0.06]'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <Icon
            className={`w-4 h-4 shrink-0 transition-colors ${
              isActive ? 'text-white' : 'text-slate-400'
            }`}
          />
          <span className="truncate whitespace-nowrap">{item.label}</span>
        </div>
        {isActive && <span className="w-1.5 h-1.5 rounded-full bg-[#FF922E] shrink-0" />}
      </button>
    );
  };

  return (
    <>
      {/* Mobile Backdrop */}
      {isMobileOpen && (
        <div
          onClick={onCloseMobile}
          className="fixed inset-0 bg-[#101C36]/70 z-40 md:hidden backdrop-blur-[2px] transition-opacity"
        />
      )}

      {/* Deep Navy Architectural Sidebar */}
      <aside
        className={`fixed md:relative inset-y-0 left-0 z-50 w-64 bg-gradient-to-b from-[#101C36] to-[#0B152A] text-slate-300 flex flex-col shrink-0 transition-transform duration-200 ease-out md:translate-x-0 overflow-hidden ${
          isMobileOpen ? 'translate-x-0' : '-translate-x-full'
        } border-r border-white/10`}
      >
        {/* Subtle Architectural Glow Arc */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-24 w-56 h-56 rounded-full bg-[#2457D6]/20 blur-2xl"
        />

        {/* Mobile Header */}
        <div className="flex md:hidden items-center justify-between px-4 h-14 border-b border-white/10 relative z-10">
          <div className="flex items-center gap-2.5">
            <img
              src="/assets/aistudio/1794745645915_b3e090ec.jpg"
              alt="STOQWISE Logo"
              className="w-8 h-8 rounded-lg object-cover bg-white ring-1 ring-white/20 shrink-0"
            />
            <span className="font-bold text-white text-base tracking-tight">STOQWISE</span>
          </div>
          <button
            onClick={onCloseMobile}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
            aria-label="Close navigation"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Primary Intake & Scan CTAs */}
        {(canRegister || onOpenScanWaybill) && (
          <div className="p-4 border-b border-white/10 relative z-10 space-y-2">
            {canRegister && (
              <button
                onClick={handleRegisterClick}
                className="w-full flex items-center justify-center gap-2 bg-gradient-to-r from-[#2457D6] to-[#1D48BA] hover:from-[#2C62EB] hover:to-[#2457D6] text-white font-semibold py-2.5 px-3.5 rounded-xl text-sm shadow-md shadow-[#2457D6]/25 transition-all active:scale-[0.98] cursor-pointer"
              >
                <span className="w-5 h-5 rounded-md bg-[#FF922E] text-[#101C36] flex items-center justify-center shrink-0">
                  <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                </span>
                <span className="whitespace-nowrap">Register Consignment</span>
              </button>
            )}
            {onOpenScanWaybill && (
              <button
                type="button"
                onClick={() => {
                  onOpenScanWaybill();
                  onCloseMobile();
                }}
                className="w-full flex items-center justify-center gap-2 bg-white/[0.08] hover:bg-white/[0.15] border border-white/15 text-white font-semibold py-2.5 px-3.5 rounded-xl text-xs transition-all active:scale-[0.98] cursor-pointer"
              >
                <ScanSearch className="w-4 h-4 text-[#FF922E] shrink-0" />
                <span className="whitespace-nowrap">Scan Waybill</span>
              </button>
            )}
          </div>
        )}

        {/* Navigation Groups */}
        <nav className="flex-1 px-3 py-4 space-y-5 overflow-y-auto relative z-10">
          <div>
            <p className="px-3 mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Operations
            </p>
            <div className="space-y-1">{primaryNav.map(renderNavItem)}</div>
          </div>

          <div className="pt-4 border-t border-white/10">
            <p className="px-3 mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Fleet, Reports &amp; Network
            </p>
            <div className="space-y-1">{networkNav.map(renderNavItem)}</div>
          </div>
        </nav>

        {/* Customer Self-Service Waybill Portal Link */}
        {onOpenCustomerPortal && (
          <div className="p-3 border-t border-white/10 relative z-10">
            <button
              type="button"
              onClick={() => {
                onOpenCustomerPortal();
                onCloseMobile();
              }}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-3 bg-white/[0.07] hover:bg-white/[0.12] text-white rounded-xl text-xs font-semibold transition-colors border border-white/15 cursor-pointer"
            >
              <Link2 className="w-3.5 h-3.5 text-[#FF922E] shrink-0" />
              <span className="whitespace-nowrap">Customer Waybill Link</span>
            </button>
          </div>
        )}

        {/* Company Footer Identity */}
        <div className="px-4 py-3.5 border-t border-white/10 bg-[#0B152A]/60 text-xs relative z-10">
          <p className="font-semibold text-white truncate">
            {company?.name || 'STOQWISE Carrier Hub'}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5 font-mono">
            {company?.code ? `Code · ${company.code}` : 'Multi-Branch Network'}
          </p>
        </div>
      </aside>
    </>
  );
};
