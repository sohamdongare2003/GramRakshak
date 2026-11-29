import { initializeApp } from 'firebase/app'
import { getAuth, connectAuthEmulator } from 'firebase/auth'

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || (import.meta.env.DEV ? 'AIzaSyDlQFedSrXE5J_h78Q7BxOdG_gWaET5hyw' : ''),
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || (import.meta.env.DEV ? 'gramrakshak-b2479.firebaseapp.com' : ''),
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || (import.meta.env.DEV ? 'gramrakshak-b2479' : ''),
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || (import.meta.env.DEV ? 'gramrakshak-b2479.appspot.com' : ''),
  appId: import.meta.env.VITE_FIREBASE_APP_ID || (import.meta.env.DEV ? '1:1072537851799:web:1924b3607d9207c5f596d2' : ''),
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || (import.meta.env.DEV ? '1234567890' : ''),
}

const missingConfig = Object.entries(firebaseConfig)
  .filter(([, value]) => !value)
  .map(([key]) => key)  

if (!import.meta.env.DEV && missingConfig.length > 0) {
  throw new Error(`Firebase is not configured. Missing values: ${missingConfig.join(', ')}`)
}

export const app = initializeApp(firebaseConfig)
export const auth = getAuth(app)

if (import.meta.env.DEV) {
  auth.settings.appVerificationDisabledForTesting = true
  connectAuthEmulator(auth, 'http://127.0.0.1:9099')
}
