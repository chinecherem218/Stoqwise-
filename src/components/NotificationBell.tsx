import React from 'react';
import { Bell } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useNotifications } from '../context/NotificationContext';

interface NotificationBellProps {
  isActive?: boolean;
  onOpenNotifications: () => void;
}

export const NotificationBell: React.FC<NotificationBellProps> = ({
  isActive = false,
  onOpenNotifications,
}) => {
  const { user } = useAuth();
  const { unreadCount, refreshNotifications } = useNotifications();

  if (!user) return null;

  const handleClick = () => {
    refreshNotifications();
    onOpenNotifications();
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      className={`relative p-2 h-9 w-9 rounded-xl border flex items-center justify-center transition-colors cursor-pointer ${
        isActive
          ? 'bg-[#2457D6] border-[#2457D6] text-white shadow-xs'
          : 'bg-[#EEF4FF] hover:bg-[#DCE6FA] border-[#C5D6F5] text-[#101C36]'
      }`}
      aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
      title="Open Notifications"
    >
      <Bell
        className={`w-4 h-4 ${
          isActive ? 'text-white' : unreadCount > 0 ? 'text-[#2457D6]' : 'text-slate-600'
        }`}
      />
      {unreadCount > 0 && (
        <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#FF922E] text-white text-[10px] font-bold flex items-center justify-center tabular-nums shadow-xs ring-2 ring-white">
          {unreadCount > 99 ? '99+' : unreadCount}
        </span>
      )}
    </button>
  );
};
