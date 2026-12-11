import { initializeApp, getApps } from 'firebase/app'
import { getDatabase, ref, connectDatabaseEmulator } from 'firebase/database'
import { getAuth, connectAuthEmulator } from 'firebase/auth'
import { ROOT } from './data/paths'

// Firebase web config. These values identify the project; they are NOT
// secrets (every Firebase web app ships them). Access control is enforced by
// Firebase Authentication + database.rules.json on Google's servers.
const PRODUCTION_CONFIG = {
  apiKey:            'AIzaSyB95bx2d_rf6IRxGP3XM3byz-tTGDJ3xWE',
  authDomain:        'talkscape-by-renata.firebaseapp.com',
  databaseURL:       'https://talkscape-by-renata-default-rtdb.firebaseio.com',
  projectId:         'talkscape-by-renata',
  storageBucket:     'talkscape-by-renata.firebasestorage.app',
  messagingSenderId: '1085953776570',
  appId:             '1:1085953776570:web:62e52e73a7ed7e02931b83',
}

// A rehearsal ("staging") build can point at a separate Firebase project:
//   VITE_FIREBASE_CONFIG='{"apiKey":"...","authDomain":"...",...}' npm run build
// It is that project's public web config (not a secret). Unset = production.
const override = import.meta.env.VITE_FIREBASE_CONFIG
export const firebaseConfig = override ? JSON.parse(override) : PRODUCTION_CONFIG

// Local development/testing against the Firebase Emulator Suite
// (VITE_USE_EMULATORS=true npm run dev). Never set in production builds.
export const USE_EMULATORS = import.meta.env.VITE_USE_EMULATORS === 'true'

export function connectEmulators(appInstance) {
  if (!USE_EMULATORS) return
  connectAuthEmulator(getAuth(appInstance), 'http://127.0.0.1:9099', { disableWarnings: true })
  connectDatabaseEmulator(getDatabase(appInstance), '127.0.0.1', 9000)
}

export const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig)
export const auth = getAuth(app)
connectEmulators(app)

// The Realtime Database SDK opens its socket the first time a ref is created,
// so refs are built lazily: public pages that never touch data never connect.
let rootRef = null
export const getRoot = () => (rootRef ??= ref(getDatabase(app), ROOT))
export const dbRef = path => ref(getDatabase(app), path)
