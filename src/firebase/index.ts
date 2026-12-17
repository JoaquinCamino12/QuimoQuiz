import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, signInAnonymously, onAuthStateChanged, type Auth } from 'firebase/auth';
import { getFirestore, type Firestore } from 'firebase/firestore';
import { firebaseConfig } from '@/firebase/config';
import { reportAuthError } from '@/firebase/auth-error';

let authInstance: Auth | null = null;
let firestoreInstance: Firestore | null = null;
let firebaseAppInstance: FirebaseApp | null = null;
let authListenerAttached = false;

const envConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

function resolveConfig() {
  return Object.values(envConfig).some(Boolean) ? envConfig : firebaseConfig;
}

export function initializeFirebase() {
  if (!getApps().length) {
    // Environment variables win over the checked-in project config so the app
    // can be pointed at another Firebase project without touching source.
    firebaseAppInstance = initializeApp(resolveConfig());
  } else {
    firebaseAppInstance = getApps()[0];
  }

  const firebaseApp = firebaseAppInstance;

  if (!authInstance) {
    authInstance = getAuth(firebaseApp);
  }
  if (!firestoreInstance) {
    firestoreInstance = getFirestore(firebaseApp);
  }

  const auth = authInstance;
  const firestore = firestoreInstance;

  if (!authListenerAttached) {
    authListenerAttached = true;
    onAuthStateChanged(auth, (user) => {
      if (!user) {
        // Signed-out users play as anonymous guests. Errors are surfaced by the provider.
        signInAnonymously(auth).catch((e) => {
          console.error('Anonymous sign-in failed:', e);
          reportAuthError(e);
        });
      }
    });
  }

  return {
    firebaseApp,
    auth,
    firestore,
  };
}

export function getSdks(firebaseApp: FirebaseApp) {
  return {
    firebaseApp,
    auth: getAuth(firebaseApp),
    firestore: getFirestore(firebaseApp),
  };
}

export * from './provider';
export * from './client-provider';
export * from './firestore/use-collection';
export * from './firestore/use-doc';
export * from './non-blocking-updates';
export * from './non-blocking-login';
export * from './errors';
export * from './error-emitter';
export * from './auth-error';
