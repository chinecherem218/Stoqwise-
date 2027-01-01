import './utils/api';
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import { hasActiveFormDrafts } from './utils/formDraftStorage';

declare const __APP_VERSION__: string;

const CURRENT_APP_VERSION =
  typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '';
const RELOADED_VERSION_KEY = 'stoqwise_reloaded_version';
const UPDATE_CHECK_INTERVAL_MS = 5 * 60 * 1000;

let pendingApplyUpdate: (() => void) | null = null;
const updateListeners = new Set<(available: boolean) => void>();

function notifyUpdateAvailable(applyFn: () => void) {
  pendingApplyUpdate = applyFn;
  updateListeners.forEach((listener) => listener(true));
}

function reloadOnceSafely(targetVersion?: string) {
  if (targetVersion) {
    try {
      if (window.sessionStorage.getItem(RELOADED_VERSION_KEY) === targetVersion) {
        return;
      }
      window.sessionStorage.setItem(RELOADED_VERSION_KEY, targetVersion);
    } catch {
      // Ignore storage access errors in restricted browsing modes
    }
  }
  window.location.reload();
}

function handleAvailableUpdate(applyFn: () => void, targetVersion?: string) {
  if (!hasActiveFormDrafts()) {
    applyFn();
    return;
  }
  notifyUpdateAvailable(() => {
    if (targetVersion) {
      try {
        window.sessionStorage.setItem(RELOADED_VERSION_KEY, targetVersion);
      } catch {
        // Ignore storage errors
      }
    }
    applyFn();
  });
}

let activeRegistration: ServiceWorkerRegistration | null = null;
let didReloadForController = false;
let isCheckingVersion = false;

async function checkForNewVersion() {
  if (isCheckingVersion || !navigator.onLine) return;
  isCheckingVersion = true;
  try {
    await activeRegistration?.update().catch(() => {});

    const res = await fetch(`/version.json?t=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache' },
    });
    if (!res.ok) return;
    const data = await res.json();
    const remoteVersion = typeof data?.version === 'string' ? data.version.trim() : '';
    if (!remoteVersion || !CURRENT_APP_VERSION || remoteVersion === CURRENT_APP_VERSION) {
      return;
    }

    // Trigger SW check first; if no SW handles it, fall back to a guarded reload.
    await activeRegistration?.update().catch(() => {});
    try {
      if (window.sessionStorage.getItem(RELOADED_VERSION_KEY) === remoteVersion) {
        return;
      }
    } catch {
      // Ignore storage access errors on older or restricted browsers
    }
    handleAvailableUpdate(() => reloadOnceSafely(remoteVersion), remoteVersion);
  } catch {
    // Ignore transient network errors when checking updates offline or on weak data
  } finally {
    isCheckingVersion = false;
  }
}

const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    handleAvailableUpdate(() => {
      void updateSW(true);
    });
  },
  onRegisteredSW(_swUrl, registration) {
    activeRegistration = registration || null;
    if (registration) {
      void registration.update().catch(() => {});
    }
  },
});

if (typeof window !== 'undefined') {
  const hadController = Boolean(navigator.serviceWorker?.controller);
  navigator.serviceWorker?.addEventListener('controllerchange', () => {
    if (!hadController || didReloadForController) return;
    didReloadForController = true;
    handleAvailableUpdate(() => reloadOnceSafely());
  });

  window.addEventListener('online', () => {
    void checkForNewVersion();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void checkForNewVersion();
    }
  });

  window.setInterval(() => {
    void checkForNewVersion();
  }, UPDATE_CHECK_INTERVAL_MS);

  window.setTimeout(() => {
    void checkForNewVersion();
  }, 4000);
}

const AppUpdateBanner: React.FC = () => {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const listener = (available: boolean) => setVisible(available);
    updateListeners.add(listener);
    if (pendingApplyUpdate) setVisible(true);
    return () => {
      updateListeners.delete(listener);
    };
  }, []);

  if (!visible) return null;

  return (
    <div
      role="status"
      className="fixed bottom-4 right-4 z-[150] max-w-xs rounded-xl bg-[#101C36] text-white border border-[#2457D6]/60 shadow-xl p-3.5 flex items-center gap-3"
    >
      <div className="min-w-0 flex-1">
        <p className="text-xs font-bold">Update ready</p>
        <p className="text-[11px] text-slate-200 leading-snug">
          Refresh when ready to load the latest STOQWISE version.
        </p>
      </div>
      <button
        type="button"
        onClick={() => {
          setVisible(false);
          pendingApplyUpdate?.();
        }}
        className="shrink-0 rounded-lg bg-[#0D9488] hover:bg-[#0F766E] px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
      >
        Refresh
      </button>
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <>
    <App />
    <AppUpdateBanner />
  </>
);
