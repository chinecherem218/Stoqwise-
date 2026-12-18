import './utils/api';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import { hasActiveFormDrafts } from './utils/formDraftStorage';

// Register PWA Service Worker without triggering abrupt page reloads while a user
// has open modals or active form drafts (e.g. when returning from mobile camera).
const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    if (!hasActiveFormDrafts()) {
      void updateSW(false);
    }
  },
});

createRoot(document.getElementById('root')!).render(<App />);
