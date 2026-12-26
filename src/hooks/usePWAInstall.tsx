import React, { useEffect, useState } from 'react';
import { Download, Smartphone, WifiOff } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

interface PWAInstallState {
  deferredPrompt: BeforeInstallPromptEvent | null;
  isInstalled: boolean;
  isInstalling: boolean;
  isIOS: boolean;
}

const listeners = new Set<() => void>();
let initialized = false;

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

function detectIOS(): boolean {
  if (typeof window === 'undefined') return false;
  return /iphone|ipad|ipod/.test(window.navigator.userAgent.toLowerCase());
}

const store: PWAInstallState = {
  deferredPrompt: null,
  isInstalled: detectStandalone(),
  isInstalling: false,
  isIOS: detectIOS(),
};

function emitChange() {
  listeners.forEach((listener) => listener());
}

function initPWAInstallStore() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  store.isInstalled = detectStandalone();
  store.isIOS = detectIOS();

  const standaloneMedia = window.matchMedia('(display-mode: standalone)');
  const onDisplayModeChange = (event: MediaQueryListEvent) => {
    if (event.matches) {
      store.isInstalled = true;
      store.deferredPrompt = null;
      store.isInstalling = false;
      emitChange();
    }
  };

  if (typeof standaloneMedia.addEventListener === 'function') {
    standaloneMedia.addEventListener('change', onDisplayModeChange);
  } else if (typeof standaloneMedia.addListener === 'function') {
    standaloneMedia.addListener(onDisplayModeChange);
  }

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    if (detectStandalone()) {
      store.isInstalled = true;
      store.deferredPrompt = null;
    } else {
      store.deferredPrompt = e as BeforeInstallPromptEvent;
    }
    emitChange();
  });

  window.addEventListener('appinstalled', () => {
    store.isInstalled = true;
    store.deferredPrompt = null;
    store.isInstalling = false;
    emitChange();
  });
}

export function usePWAInstall() {
  const [, forceUpdate] = useState(0);

  useEffect(() => {
    initPWAInstallStore();
    const listener = () => forceUpdate((tick) => tick + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  const install = async (): Promise<boolean> => {
    if (store.isInstalled || store.isInstalling || !store.deferredPrompt) {
      return false;
    }

    const promptEvent = store.deferredPrompt;
    // BeforeInstallPromptEvent is single-use in Chromium; clear it immediately before awaiting.
    store.deferredPrompt = null;
    store.isInstalling = true;
    emitChange();

    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      if (outcome === 'accepted') {
        store.isInstalled = true;
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      store.isInstalling = false;
      emitChange();
    }
  };

  return {
    isInstallable: Boolean(store.deferredPrompt) && !store.isInstalled,
    isInstalled: store.isInstalled,
    isInstalling: store.isInstalling,
    isIOS: store.isIOS,
    install,
  };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}

export const PWAInstallButton: React.FC<{
  className?: string;
  label?: string;
}> = ({ className = '', label = 'Install STOQWISE' }) => {
  const { isInstallable, isInstalled, isInstalling, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        disabled={isInstalling}
        onClick={install}
        className={`inline-flex items-center justify-center gap-2 rounded-lg bg-[#0D9488] hover:bg-[#0F766E] disabled:opacity-60 px-4 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[40px] ${className}`}
      >
        <Download className="w-4 h-4 shrink-0" />
        <span>{isInstalling ? 'Opening prompt…' : label}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={`inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[40px] ${className}`}
        >
          <Smartphone className="w-4 h-4 text-[#0D9488] shrink-0" />
          <span>Install on iOS</span>
        </button>

        {showIOSGuide && (
          <div
            onClick={() => setShowIOSGuide(false)}
            className="fixed inset-0 z-[130] flex items-center justify-center bg-slate-950/60 p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-2xl bg-white p-6 border border-slate-200 space-y-3"
            >
              <h3 className="text-base font-bold text-slate-900">Install STOQWISE on iPhone or iPad</h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                1. Tap the <strong>Share</strong> button in Safari&apos;s toolbar.
                <br />
                2. Scroll down and tap <strong>Add to Home Screen</strong>.
                <br />
                3. Open STOQWISE directly from your home screen.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full py-2.5 rounded-lg bg-slate-900 text-white text-xs font-semibold cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export const OfflineIndicator: React.FC<{ message?: string }> = ({
  message = 'You are offline — Live sync resumes automatically when reconnected',
}) => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-4 left-4 z-[140] inline-flex items-center gap-2 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white border border-amber-500 shadow-lg"
    >
      <WifiOff className="w-4 h-4 shrink-0" />
      <span>{message}</span>
    </div>
  );
};
