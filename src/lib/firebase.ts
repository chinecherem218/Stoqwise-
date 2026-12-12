import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();

export function getVerifierAuth() {
  const existing = getApps().find((a) => a.name === 'stoqwise-verifier');
  const verifierApp = existing || initializeApp(firebaseConfig, 'stoqwise-verifier');
  return getAuth(verifierApp);
}
