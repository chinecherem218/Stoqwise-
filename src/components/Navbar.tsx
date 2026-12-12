import React from 'react';
import { useAuth } from '../context/AuthContext';
import { useSync } from '../context/SyncContext';
import {
  Wifi,
  WifiOff,
  RefreshCw,
  LogOut,
  Building2,
  MapPin,
  Menu,
  Link2,
} from 'lucide-react';
import { NotificationBell } from './NotificationBell';
import { PWAInstallButton } from '../hooks/usePWAInstall';

interface NavbarProps {
  onToggleMobileMenu: () => void;
  selectedBranchId: string;
  onSelectBranch: (branchId: string) => void;
  onOpenCustomerPortal?: () => void;
  isNotificationsActive?: boolean;
  onOpenNotifications: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  onToggleMobileMenu,
  selectedBranchId,
  onSelectBranch,
  onOpenCustomerPortal,
  isNotificationsActive = false,
  onOpenNotifications,
}) => {
  const { user, company, logout } = useAuth();
  const { isOnline, syncStatus, pendingCount, triggerSync, branches } = useSync();

  return (
    <header className="bg-white/95 backdrop-blur-md border-b border-[#DCE6FA] sticky top-0 z-40">
      <div className="w-full px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-14 sm:h-16 gap-3">
          {/* Left: Mobile Toggle & Geometric Brand Mark */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={onToggleMobileMenu}
              className="md:hidden p-2 -ml-2 rounded-lg text-[#101C36] hover:bg-[#EEF4FF] focus:outline-none transition-colors cursor-pointer"
              aria-label="Toggle menu"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2.5 shrink-0">
              <img
                src="/assets/aistudio/1794745645915_b3e090ec.jpg"
                alt="STOQWISE Logo"
                className="w-9 h-9 rounded-xl object-cover bg-white border border-[#DCE6FA] shadow-xs shrink-0"
              />
              <span className="font-bold text-lg tracking-tight text-[#101C36]">
                STOQWISE
              </span>
            </div>

            {company?.name && (
              <div className="hidden xl:flex items-center gap-2 pl-3.5 ml-1 border-l border-[#DCE6FA] text-xs text-slate-600 min-w-0">
                <Building2 className="w-3.5 h-3.5 text-[#2457D6] shrink-0" />
                <span className="font-semibold text-[#101C36] truncate max-w-[200px]">
                  {company.name}
                </span>
                {company.code && (
                  <span className="font-mono text-[11px] font-bold text-[#2457D6] bg-[#EEF4FF] px-2 py-0.5 rounded-md border border-[#C5D6F5]">
                    {company.code}
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Center / Right Controls */}
          <div className="flex items-center gap-2 sm:gap-3">
            {/* Branch Selector */}
            {branches.length > 0 && (
              <div className="hidden lg:flex items-center gap-1.5 bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl px-3 h-9 transition-colors hover:border-[#2457D6]/50">
                <MapPin className="w-3.5 h-3.5 text-[#2457D6] shrink-0" />
                <select
                  value={selectedBranchId}
                  onChange={(e) => onSelectBranch(e.target.value)}
                  className="bg-transparent border-0 text-[#101C36] text-xs font-semibold focus:outline-none focus:ring-0 focus:shadow-none cursor-pointer pr-1 py-0"
                  aria-label="Filter by branch"
                >
                  <option value="all">All Branches ({branches.length})</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} [{b.code}]
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Quiet Sync Status */}
            <div className="flex items-center gap-1.5">
              {isOnline ? (
                <div className="flex items-center gap-1.5 px-2.5 h-9 text-xs font-medium text-[#101C36]/75">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      syncStatus === 'synced' ? 'bg-emerald-500' : 'bg-[#FF922E]'
                    }`}
                  />
                  <Wifi className="w-3.5 h-3.5 text-slate-400 sm:hidden" />
                  <span className="hidden sm:inline whitespace-nowrap">
                    {syncStatus === 'syncing'
                      ? 'Syncing'
                      : pendingCount > 0
                      ? `${pendingCount} pending`
                      : 'Online'}
                  </span>
                </div>
              ) : (
                <div className="flex items-center gap-1.5 px-2.5 h-9 text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg">
                  <WifiOff className="w-3.5 h-3.5 text-rose-600" />
                  <span className="whitespace-nowrap">Offline ({pendingCount})</span>
                </div>
              )}

              {pendingCount > 0 && isOnline && (
                <button
                  onClick={triggerSync}
                  className="p-2 rounded-lg border border-[#C5D6F5] bg-[#EEF4FF] hover:bg-blue-100 text-[#2457D6] transition-colors cursor-pointer"
                  title="Sync offline changes now"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${syncStatus === 'syncing' ? 'animate-spin' : ''}`}
                  />
                </button>
              )}
            </div>

            <PWAInstallButton label="Install App" />

            {onOpenCustomerPortal && (
              <button
                type="button"
                onClick={onOpenCustomerPortal}
                className="hidden sm:inline-flex items-center gap-1.5 px-3.5 h-9 bg-[#EEF4FF] hover:bg-[#E0ECFF] text-[#101C36] border border-[#C5D6F5] rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-all active:scale-[0.98] cursor-pointer"
                title="Customer Pre-Registration Link & Portal"
              >
                <Link2 className="w-3.5 h-3.5 text-[#2457D6]" />
                <span>Customer Portal</span>
              </button>
            )}

            <NotificationBell
              isActive={isNotificationsActive}
              onOpenNotifications={onOpenNotifications}
            />

            {/* User Identity */}
            <div className="hidden sm:flex items-center gap-2.5 pl-3 border-l border-[#DCE6FA]">
              <div className="w-8 h-8 rounded-full bg-gradient-to-br from-[#101C36] to-[#2457D6] text-white flex items-center justify-center font-bold text-xs shrink-0 ring-2 ring-[#EEF4FF]">
                {user?.fullName ? user.fullName.charAt(0).toUpperCase() : 'U'}
              </div>
              <div className="text-left leading-tight">
                <p className="text-xs font-bold text-[#101C36] whitespace-nowrap max-w-[140px] truncate">
                  {user?.fullName}
                </p>
                <p className="text-[11px] text-slate-500 capitalize">
                  {user?.role}
                </p>
              </div>
            </div>

            {/* Sign Out */}
            <button
              onClick={logout}
              className="inline-flex items-center gap-1.5 px-2.5 h-9 rounded-lg text-slate-600 hover:text-[#101C36] hover:bg-[#EEF4FF] text-xs font-semibold transition-colors cursor-pointer shrink-0"
              title="Sign Out"
            >
              <LogOut className="w-4 h-4" />
              <span className="hidden md:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </div>
    </header>
  );
};
