import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { User, Company, CompanySubscriptionInfo } from '../types';

interface AuthContextType {
  user: User | null;
  company: Company | null;
  subscription: CompanySubscriptionInfo | null;
  isLoading: boolean;
  login: (email: string, password: string, rememberMe?: boolean) => Promise<{ success: boolean; error?: string }>;
  registerCompany: (data: any) => Promise<{ success: boolean; error?: string }>;
  recoverPassword: (email: string, newPassword: string, firebaseIdToken: string) => Promise<{ success: boolean; error?: string }>;
  logout: () => void;
  updateCompany: (company: Company) => void;
  updateUser: (user: User) => void;
  refreshSubscription: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const USER_STORAGE_KEY = 'stoqwise_user_session';
const COMPANY_STORAGE_KEY = 'stoqwise_company_session';
const SUBSCRIPTION_STORAGE_KEY = 'stoqwise_subscription_session';

export const REMEMBERED_CREDENTIALS_KEY = 'stoqwise_remembered_credentials';

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [company, setCompany] = useState<Company | null>(null);
  const [subscription, setSubscription] = useState<CompanySubscriptionInfo | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const logout = useCallback(() => {
    setUser(null);
    setCompany(null);
    setSubscription(null);
    localStorage.removeItem(USER_STORAGE_KEY);
    localStorage.removeItem(COMPANY_STORAGE_KEY);
    localStorage.removeItem(SUBSCRIPTION_STORAGE_KEY);
  }, []);

  const fetchSubscription = useCallback(async (u: User) => {
    try {
      const res = await fetch('/api/subscription/status', {
        headers: {
          'x-user-id': u.id,
          'x-company-id': u.companyId,
        },
      });
      if (res.status === 401) {
        logout();
        return;
      }
      if (res.ok) {
        const ct = res.headers.get('content-type') || '';
        if (!ct.includes('application/json')) return;
        const data = await res.json();
        if (data.subscription) {
          setSubscription(data.subscription);
          localStorage.setItem(SUBSCRIPTION_STORAGE_KEY, JSON.stringify(data.subscription));
        }
      }
    } catch (e) {
      console.error('Error refreshing subscription status:', e);
    }
  }, [logout]);

  // Load saved session on startup
  useEffect(() => {
    try {
      const savedUser = localStorage.getItem(USER_STORAGE_KEY);
      const savedCompany = localStorage.getItem(COMPANY_STORAGE_KEY);
      const savedSub = localStorage.getItem(SUBSCRIPTION_STORAGE_KEY);
      if (savedUser && savedCompany) {
        const parsedUser = JSON.parse(savedUser) as User;
        setUser(parsedUser);
        setCompany(JSON.parse(savedCompany));
        if (savedSub) {
          setSubscription(JSON.parse(savedSub));
        }
        fetchSubscription(parsedUser);
      }
    } catch (e) {
      console.error('Error loading session from storage:', e);
    } finally {
      setIsLoading(false);
    }
  }, [fetchSubscription]);

  const refreshSubscription = useCallback(async () => {
    if (user) {
      await fetchSubscription(user);
    }
  }, [user, fetchSubscription]);

  const login = async (email: string, password: string, rememberMe: boolean = true) => {
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        return { success: false, error: data.error || 'Login failed' };
      }

      setUser(data.user);
      setCompany(data.company);
      if (data.subscription) {
        setSubscription(data.subscription);
        localStorage.setItem(SUBSCRIPTION_STORAGE_KEY, JSON.stringify(data.subscription));
      } else {
        fetchSubscription(data.user);
      }
      localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(data.user));
      localStorage.setItem(COMPANY_STORAGE_KEY, JSON.stringify(data.company));

      if (rememberMe) {
        localStorage.setItem(
          REMEMBERED_CREDENTIALS_KEY,
          JSON.stringify({
            email: email.trim(),
            rememberMe: true,
            fullName: data.user.fullName,
            role: data.user.role,
            companyName: data.company.name,
          })
        );
      } else {
        localStorage.removeItem(REMEMBERED_CREDENTIALS_KEY);
      }

      return { success: true };
    } catch (err: any) {
      // Offline fallback: check if matches cached user
      const savedUser = localStorage.getItem(USER_STORAGE_KEY);
      const savedCompany = localStorage.getItem(COMPANY_STORAGE_KEY);
      if (savedUser && savedCompany) {
        const u = JSON.parse(savedUser);
        if (u.email.toLowerCase() === email.trim().toLowerCase()) {
          setUser(u);
          setCompany(JSON.parse(savedCompany));
          return { success: true };
        }
      }
      return { success: false, error: 'Network error or server unreachable. Please check connection.' };
    }
  };

  const registerCompany = async (formData: any) => {
    try {
      const res = await fetch('/api/auth/register-company', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        return { success: false, error: data.error || 'Registration failed' };
      }

      setUser(data.user);
      setCompany(data.company);
      if (data.subscription) {
        setSubscription(data.subscription);
        localStorage.setItem(SUBSCRIPTION_STORAGE_KEY, JSON.stringify(data.subscription));
      } else {
        fetchSubscription(data.user);
      }
      localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(data.user));
      localStorage.setItem(COMPANY_STORAGE_KEY, JSON.stringify(data.company));

      // Remember newly registered admin email
      if (formData.adminEmail) {
        localStorage.setItem(
          REMEMBERED_CREDENTIALS_KEY,
          JSON.stringify({
            email: formData.adminEmail.trim(),
            rememberMe: true,
            fullName: data.user.fullName,
            role: data.user.role,
            companyName: data.company.name,
          })
        );
      }

      return { success: true };
    } catch (err: any) {
      return { success: false, error: 'Registration failed due to network error.' };
    }
  };

  const recoverPassword = async (email: string, newPassword: string, firebaseIdToken: string) => {
    try {
      const res = await fetch('/api/auth/recover-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, newPassword, firebaseIdToken }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        return { success: false, error: data.error || 'Password recovery failed' };
      }

      const remembered = localStorage.getItem(REMEMBERED_CREDENTIALS_KEY);
      if (remembered) {
        try {
          const parsed = JSON.parse(remembered);
          if (parsed.email?.toLowerCase() === email.trim().toLowerCase()) {
            delete parsed.password;
            localStorage.setItem(REMEMBERED_CREDENTIALS_KEY, JSON.stringify(parsed));
          }
        } catch (e) {}
      }

      return { success: true };
    } catch (err: any) {
      return { success: false, error: 'Network error during password recovery.' };
    }
  };

  const updateCompany = (updated: Company) => {
    setCompany(updated);
    localStorage.setItem(COMPANY_STORAGE_KEY, JSON.stringify(updated));
  };

  const updateUser = (updated: User) => {
    setUser(updated);
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(updated));
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        company,
        subscription,
        isLoading,
        login,
        registerCompany,
        recoverPassword,
        logout,
        updateCompany,
        updateUser,
        refreshSubscription,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
