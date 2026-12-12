import React, { useState, useMemo } from 'react';
import {
  Bell,
  Check,
  CheckCheck,
  MailOpen,
  Mail,
  Trash2,
  RefreshCw,
  Megaphone,
  Building2,
  Clock,
  AlertCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useNotifications } from '../context/NotificationContext';
import { renderFormattedRichText } from '../utils/formatRichText';

export const NotificationsView: React.FC = () => {
  const { company } = useAuth();
  const {
    notifications,
    unreadCount,
    loading,
    error,
    refreshNotifications,
    markAsRead,
    markAsUnread,
    markAllRead,
    deleteNotification,
  } = useNotifications();

  const [filter, setFilter] = useState<'all' | 'unread' | 'read'>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);

  const readCount = notifications.length - unreadCount;

  const filteredNotifications = useMemo(() => {
    if (filter === 'unread') return notifications.filter((n) => !n.isRead);
    if (filter === 'read') return notifications.filter((n) => !!n.isRead);
    return notifications;
  }, [notifications, filter]);

  const handleToggleRead = async (id: string, currentlyRead: boolean) => {
    setBusyId(id);
    try {
      if (currentlyRead) {
        await markAsUnread(id);
      } else {
        await markAsRead(id);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    try {
      await deleteNotification(id);
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkAllRead = async () => {
    if (unreadCount === 0) return;
    setMarkingAll(true);
    try {
      await markAllRead();
    } finally {
      setMarkingAll(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Deep Navy Architectural Header */}
      <div className="rounded-3xl bg-stoq-navy-mesh text-white p-6 sm:p-7 shadow-lg shadow-[#101C36]/15 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs font-bold uppercase tracking-wider text-[#FF922E] flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-[#FF922E]" />
            <span>Inbox &amp; Platform Updates</span>
          </p>
          <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
            Notifications
          </h1>
          <p className="text-xs sm:text-sm text-slate-300 tabular-nums">
            {unreadCount > 0
              ? `${unreadCount} unread notification${unreadCount === 1 ? '' : 's'} · ${notifications.length} total`
              : notifications.length > 0
              ? `All ${notifications.length} notification${notifications.length === 1 ? '' : 's'} read`
              : 'No notifications in your inbox'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {unreadCount > 0 && (
            <button
              type="button"
              disabled={markingAll}
              onClick={handleMarkAllRead}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[42px] bg-[#2457D6] hover:bg-[#2F66EE] text-white rounded-xl text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer shadow-sm"
            >
              <CheckCheck className="w-4 h-4" />
              <span>{markingAll ? 'Marking all...' : 'Mark All as Read'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={refreshNotifications}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[42px] bg-white/10 hover:bg-white/20 border border-white/20 text-white rounded-xl text-xs font-semibold transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 px-4 py-3 rounded-2xl text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Filter & Summary Bar */}
      <div className="bg-white rounded-2xl border border-[#DCE6FA] p-4 sm:px-5 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
        <div className="inline-flex p-1 bg-[#EEF4FF] rounded-xl border border-[#C5D6F5]">
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer tabular-nums ${
              filter === 'all' ? 'bg-[#101C36] text-white shadow-xs' : 'text-slate-600 hover:text-[#101C36]'
            }`}
          >
            All ({notifications.length})
          </button>
          <button
            type="button"
            onClick={() => setFilter('unread')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer tabular-nums ${
              filter === 'unread' ? 'bg-[#FF922E] text-white shadow-xs' : 'text-slate-600 hover:text-[#101C36]'
            }`}
          >
            Unread ({unreadCount})
          </button>
          <button
            type="button"
            onClick={() => setFilter('read')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer tabular-nums ${
              filter === 'read' ? 'bg-[#2457D6] text-white shadow-xs' : 'text-slate-600 hover:text-[#101C36]'
            }`}
          >
            Read ({readCount})
          </button>
        </div>

        <p className="text-xs text-slate-500">
          Account: <span className="font-semibold text-[#101C36]">{company?.name || 'STOQWISE Account'}</span>
        </p>
      </div>

      {/* Notifications List */}
      {loading && notifications.length === 0 ? (
        <div className="bg-white rounded-3xl border border-[#DCE6FA] p-12 text-center text-slate-500 space-y-2">
          <RefreshCw className="w-8 h-8 mx-auto text-[#2457D6] animate-spin" />
          <p className="text-sm font-bold text-[#101C36]">Loading notifications...</p>
        </div>
      ) : filteredNotifications.length === 0 ? (
        <div className="bg-white rounded-3xl border border-[#DCE6FA] p-12 text-center text-slate-500 space-y-2.5">
          <Bell className="w-10 h-10 mx-auto text-[#C5D6F5]" />
          <h2 className="text-sm font-bold text-[#101C36]">
            {filter === 'unread'
              ? 'No Unread Notifications'
              : filter === 'read'
              ? 'No Read Notifications'
              : 'No Notifications Yet'}
          </h2>
          <p className="text-xs text-slate-500 max-w-sm mx-auto">
            {filter === 'all'
              ? 'Announcements and company notices sent to your account will appear here.'
              : 'Switch tabs to view your other notifications.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3.5">
          {filteredNotifications.map((n) => {
            const isUnread = !n.isRead;
            const isBusy = busyId === n.id;

            return (
              <article
                key={n.id}
                className={`rounded-2xl border transition-all overflow-hidden ${
                  isUnread
                    ? 'bg-[#F5F8FF] border-[#C5D6F5] border-l-4 border-l-[#FF922E] shadow-xs'
                    : 'bg-white border-[#DCE6FA]'
                }`}
              >
                <div className="p-5 sm:p-6 space-y-4">
                  {/* Top Row: Read/Unread Status, Scope, Date & Time */}
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2.5">
                      {isUnread ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#FFF4E8] border border-[#FDBA74] text-[#B85908] text-[11px] font-bold">
                          <span className="w-2 h-2 rounded-full bg-[#FF922E]" />
                          <span>Unread</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-slate-600 text-[11px] font-semibold">
                          <Check className="w-3 h-3 text-emerald-600" />
                          <span>Read</span>
                        </span>
                      )}

                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2457D6]">
                        {n.targetType === 'company' ? (
                          <>
                            <Building2 className="w-3.5 h-3.5" />
                            <span>Direct to {company?.name || 'Your Company'}</span>
                          </>
                        ) : (
                          <>
                            <Megaphone className="w-3.5 h-3.5" />
                            <span>STOQWISE Announcement</span>
                          </>
                        )}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 text-xs text-slate-500 tabular-nums">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      <span>{new Date(n.createdAt).toLocaleString()}</span>
                    </div>
                  </div>

                  {/* Notification Title & Message */}
                  <div className="space-y-1.5">
                    <h3
                      className={`text-sm sm:text-base leading-snug ${
                        isUnread ? 'font-bold text-[#101C36]' : 'font-semibold text-slate-700'
                      }`}
                    >
                      {n.title}
                    </h3>
                    <div className={`text-sm leading-relaxed ${isUnread ? 'text-[#101C36]' : 'text-slate-600'}`}>
                      {renderFormattedRichText(n.message)}
                    </div>
                  </div>

                  {/* Bottom Meta + Actions */}
                  <div className="pt-3.5 border-t border-[#DCE6FA] flex flex-wrap items-center justify-between gap-3">
                    <span className="text-[11px] text-slate-500">
                      From <span className="font-semibold text-[#101C36]">{n.createdBy}</span>
                      {n.readAt && n.isRead && (
                        <span className="ml-2 text-slate-400 tabular-nums">
                          · Read {new Date(n.readAt).toLocaleString()}
                        </span>
                      )}
                    </span>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleToggleRead(n.id, !!n.isRead)}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer disabled:opacity-50 ${
                          isUnread
                            ? 'bg-[#2457D6] hover:bg-[#1D46B8] text-white border-[#2457D6]'
                            : 'bg-[#EEF4FF] hover:bg-[#DCE6FA] text-[#101C36] border-[#C5D6F5]'
                        }`}
                      >
                        {isUnread ? (
                          <>
                            <MailOpen className="w-3.5 h-3.5" />
                            <span>Mark as Read</span>
                          </>
                        ) : (
                          <>
                            <Mail className="w-3.5 h-3.5 text-[#2457D6]" />
                            <span>Mark as Unread</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDelete(n.id)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
