import { initializeApp, getApps } from 'firebase/app'
import { getDatabase, ref, get, set } from 'firebase/database'

const firebaseConfig = {
  apiKey:            'AIzaSyB95bx2d_rf6IRxGP3XM3byz-tTGDJ3xWE',
  authDomain:        'talkscape-by-renata.firebaseapp.com',
  databaseURL:       'https://talkscape-by-renata-default-rtdb.firebaseio.com',
  projectId:         'talkscape-by-renata',
  storageBucket:     'talkscape-by-renata.firebasestorage.app',
  messagingSenderId: '1085953776570',
  appId:             '1:1085953776570:web:62e52e73a7ed7e02931b83',
}

const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig)

// The Realtime Database SDK opens its socket the first time a ref is created,
// so the ref is built lazily: public pages that never touch data never connect.
let rootRef = null
export const getRoot = () => (rootRef ??= ref(getDatabase(app), 'talkscape_v1'))

export const dbLoad = () =>
  get(getRoot()).then(s => (s.exists() ? s.val() : {})).catch(() => ({}))

// Same as dbLoad but REJECTS on failure instead of resolving to {}.
// Use it before any write that spreads the loaded data back into dbSave():
// dbSave() replaces the whole root, so treating a failed read as "empty"
// would erase every other record.
export const dbLoadStrict = () =>
  get(getRoot()).then(s => (s.exists() ? s.val() : {}))

export const dbSave = data =>
  set(getRoot(), data).catch(e => console.error('save error', e))
