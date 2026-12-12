import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { InAppNotification } from '../types';
import { useAuth } from './AuthContext';

interface NotificationContextValue {
  notifications: InAppNotification[];
  unreadCount: number;
  loading: boolean;
  error: string | null;
  refreshNotifications: () => Promise<void>;
  markAsRead: (notificationId: string) => Promise<boolean>;
  markAsUnread: (notificationId: string) => Promise<boolean>;
  markAllRead: () => Promise<boolean>;
  deleteNotification: (notificationId: string) => Promise<boolean>;
}

const NotificationContext = createContext<NotificationContextValue | undefined>(undefined);

export const NotificationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const [notifications, setNotifications] = useState<InAppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasLoadedRef = useRef(false);

  const authHeaders = useCallback((): Record<string, string> => {
    if (!user?.id || !user?.companyId) return {};
    return {
      'x-user-id': user.id,
      'x-company-id': user.companyId,
    };
  }, [user?.id, user?.companyId]);

  const refreshNotifications = useCallback(async () => {
    if (!user?.id || !user?.companyId) {
      setNotifications([]);
      setUnreadCount(0);
      hasLoadedRef.current = false;
      return;
    }

    if (!hasLoadedRef.current) {
      setLoading(true);
    }

    try {
      const res = await fetch('/api/notifications', {
        headers: {
          'x-user-id': user.id,
          'x-company-id': user.companyId,
        },
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data.success) {
        const list: InAppNotification[] = data.notifications || [];
        setNotifications(list);
        setUnreadCount(typeof data.unreadCount === 'number' ? data.unreadCount : list.filter((n) => !n.isRead).length);
        setError(null);
        hasLoadedRef.current = true;
      }
    } catch {
      // Ignore background offline hiccups
    } finally {
      setLoading(false);
    }
  }, [user?.id, user?.companyId]);

  useEffect(() => {
    hasLoadedRef.current = false;
    refreshNotifications();
    if (!user?.id || !user?.companyId) return;

    const interval = setInterval(refreshNotifications, 20000);
    const onFocus = () => refreshNotifications();
    window.addEventListener('focus', onFocus);

    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, [refreshNotifications, user?.id, user?.companyId]);

  const markAsRead = useCallback(
    async (notificationId: string): Promise<boolean> => {
      if (!user?.id || !user?.companyId) return false;
      const prevList = notifications;
      const now = new Date().toISOString();

      const updatedList = notifications.map((n) =>
        n.id === notificationId ? { ...n, isRead: true, readAt: n.readAt || now } : n
      );
      setNotifications(updatedList);
      setUnreadCount(updatedList.filter((n) => !n.isRead).length);
      setError(null);

      try {
        const res = await fetch(`/api/notifications/${encodeURIComponent(notificationId)}/read`, {
          method: 'POST',
          headers: authHeaders(),
        });
        if (!res.ok) {
          throw new Error('Failed to mark notification as read.');
        }
        return true;
      } catch (err: any) {
        setNotifications(prevList);
        setUnreadCount(prevList.filter((n) => !n.isRead).length);
        setError(err?.message || 'Could not update notification status.');
        return false;
      }
    },
    [notifications, user?.id, user?.companyId, authHeaders]
  );

  const markAsUnread = useCallback(
    async (notificationId: string): Promise<boolean> => {
      if (!user?.id || !user?.companyId) return false;
      const prevList = notifications;

      const updatedList = notifications.map((n) =>
        n.id === notificationId ? { ...n, isRead: false, readAt: null } : n
      );
      setNotifications(updatedList);
      setUnreadCount(updatedList.filter((n) => !n.isRead).length);
      setError(null);

      try {
        const res = await fetch(`/api/notifications/${encodeURIComponent(notificationId)}/unread`, {
          method: 'POST',
          headers: authHeaders(),
        });
        if (!res.ok) {
          throw new Error('Failed to mark notification as unread.');
        }
        return true;
      } catch (err: any) {
        setNotifications(prevList);
        setUnreadCount(prevList.filter((n) => !n.isRead).length);
        setError(err?.message || 'Could not update notification status.');
        return false;
      }
    },
    [notifications, user?.id, user?.companyId, authHeaders]
  );

  const markAllRead = useCallback(async (): Promise<boolean> => {
    if (!user?.id || !user?.companyId) return false;
    const prevList = notifications;
    const now = new Date().toISOString();

    const updatedList = notifications.map((n) => ({
      ...n,
      isRead: true,
      readAt: n.readAt || now,
    }));
    setNotifications(updatedList);
    setUnreadCount(0);
    setError(null);

    try {
      const res = await fetch('/api/notifications/read-all', {
        method: 'POST',
        headers: authHeaders(),
      });
      if (!res.ok) {
        throw new Error('Failed to mark all notifications as read.');
      }
      return true;
    } catch (err: any) {
      setNotifications(prevList);
      setUnreadCount(prevList.filter((n) => !n.isRead).length);
      setError(err?.message || 'Could not mark all notifications as read.');
      return false;
    }
  }, [notifications, user?.id, user?.companyId, authHeaders]);

  const deleteNotification = useCallback(
    async (notificationId: string): Promise<boolean> => {
      if (!user?.id || !user?.companyId) return false;
      const prevList = notifications;

      const updatedList = notifications.filter((n) => n.id !== notificationId);
      setNotifications(updatedList);
      setUnreadCount(updatedList.filter((n) => !n.isRead).length);
      setError(null);

      try {
        const res = await fetch(`/api/notifications/${encodeURIComponent(notificationId)}`, {
          method: 'DELETE',
          headers: authHeaders(),
        });
        if (!res.ok) {
          throw new Error('Failed to delete notification.');
        }
        return true;
      } catch (err: any) {
        setNotifications(prevList);
        setUnreadCount(prevList.filter((n) => !n.isRead).length);
        setError(err?.message || 'Could not delete notification.');
        return false;
      }
    },
    [notifications, user?.id, user?.companyId, authHeaders]
  );

  return (
    <NotificationContext.Provider
      value={{
        notifications,
        unreadCount,
        loading,
        error,
        refreshNotifications,
        markAsRead,
        markAsUnread,
        markAllRead,
        deleteNotification,
      }}
    >
      {children}
    </NotificationContext.Provider>
  );
};

export function useNotifications(): NotificationContextValue {
  const ctx = useContext(NotificationContext);
  if (!ctx) {
    throw new Error('useNotifications must be used within a NotificationProvider');
  }
  return ctx;
}
