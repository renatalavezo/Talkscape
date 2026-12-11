// Where each piece of TalkScape data lives in the Realtime Database.
//
// The UI components still work with the historical "flat" shape
// (db[`jsd_${sid}`], db.students, db[`acts_${jid}_w1_${taskId}`] ...).
// On the server the data is grouped by owner, so Security Rules can grant
// each learner access to their own data only:
//
//   talkscape_v1/
//     students/{id}            individual learners' profiles (no passwords)
//     courseStudents/{id}      course learners' profiles (no passwords)
//     users/{id}/{flatKey}     data the learner may read (some keys writable)
//     private/{id}/{flatKey}   teacher-only notes about a learner
//     content/{flatKey}        teacher-edited activities/journey weeks
//     <other keys>             teacher-only (payments, cadastros_pendentes, ...)
//   roles/{uid}                'teacher' | 'admin' (set in the Firebase Console)
//
// This module is plain JS with no browser APIs: it is shared by the app and
// by scripts/migration/prepare.mjs, so both route keys identically.
// database.rules.json must stay in sync with the lists below.

export const ROOT = 'talkscape_v1'

// Profile lists, stored as objects keyed by id (Firebase Auth uid === id).
export const RECORD_LISTS = ['students', 'courseStudents']

// Global content edited by the teacher and read by active learners.
export const CONTENT_PREFIXES = ['jBase_', 'acts_']

// Per-learner keys the learner may read. Prefix before `_<id>`.
export const LEARNER_READABLE = [
  'lv', 'jrn', 'jsd', 'jt', 'jew', 'hw', 'hwd', 'mat', 'fb', 'ig', 'in', 'avatar',
  'seenTour', 'seenWelcome', 'hab', 'cal', 'resv', 'sd', 'pt', 'ex', 'pew',
  'actScore', 'cq', 'cjsd', 'chab', 'cjt',
]
// ...and the subset the learner may also write (progress, habits, own choices).
// Homework: hw_ holds the teacher's statements (learner reads, never writes);
// hwd_ holds which ones the learner ticked as done ({ [homeworkId]: true }).
export const LEARNER_WRITABLE = [
  'jsd', 'cjsd', 'hab', 'chab', 'resv', 'actScore', 'avatar',
  'seenTour', 'seenWelcome', 'cq', 'hwd', 'sd',
]
// Per-learner keys only the teacher may see (diary, welcome drafts, ...).
// Any per-learner key not listed above also defaults to private.
export const TEACHER_PRIVATE = ['diary', 'welcome', 'cjrn']

// Keys that are no longer stored (passwords now live in Firebase Auth; the
// interface language is a per-device preference).
export const DROPPED_KEYS = new Set(['teacherPass', 'lang'])
export const isDroppedKey = key => DROPPED_KEYS.has(key) || key.startsWith('pwd_')

const STRUCTURAL = new Set(['students', 'courseStudents', 'users', 'private', 'content'])

export const isContentKey = key => CONTENT_PREFIXES.some(p => key.startsWith(p))
const prefixOf = key => key.slice(0, key.indexOf('_'))

// Which learner a flat key belongs to, given the known learner ids.
// Longest id first, so an id that is a prefix of another can't steal its keys.
export function ownerOf(key, ids) {
  const sorted = [...ids].sort((a, b) => b.length - a.length)
  for (const id of sorted) {
    if (key.endsWith(`_${id}`) || key.includes(`_${id}_`)) return id
  }
  return null
}

// Database path (relative to ROOT) for a flat key, or null if it is not stored.
export function pathForKey(key, ids) {
  if (isDroppedKey(key)) return null
  if (RECORD_LISTS.includes(key)) return key
  if (isContentKey(key)) return `content/${key}`
  const owner = ownerOf(key, ids)
  if (owner) {
    const area = LEARNER_READABLE.includes(prefixOf(key)) ? 'users' : 'private'
    return `${area}/${owner}/${key}`
  }
  return key // teacher-only top-level key (payments, cadastros_pendentes, cal_global...)
}

// Turn the grouped server shape back into the flat shape the UI expects.
export function flatten(tree = {}) {
  const flat = {}
  for (const [k, v] of Object.entries(tree || {})) {
    if (k === 'users' || k === 'private') {
      // Keep only keys that really belong to the folder they sit in, so a
      // learner can never plant data that the teacher would see as someone
      // else's (the rules enforce this too; this is the second line of defence).
      const ids = [
        ...Object.keys(tree.users || {}), ...Object.keys(tree.private || {}),
        ...RECORD_LISTS.flatMap(l => Object.keys(tree[l] || {})),
      ]
      for (const [id, keys] of Object.entries(v || {})) {
        for (const [key, val] of Object.entries(keys || {})) if (ownerOf(key, ids) === id) flat[key] = val
      }
    } else if (k === 'content') {
      Object.assign(flat, v)
    } else if (RECORD_LISTS.includes(k)) {
      flat[k] = Object.values(v || {}).filter(r => r && typeof r === 'object').map(safeRecord)
    } else if (!STRUCTURAL.has(k)) {
      flat[k] = v
    }
  }
  return flat
}

// Text fields of a profile are always text for the UI, whatever is stored
// (the rules enforce this for sign-ups; this guards against anything else).
const TEXT_FIELDS = ['id', 'name', 'email', 'phone', 'username', 'avatar', 'createdAt']
export function safeRecord(r) {
  const out = { ...r }
  for (const f of TEXT_FIELDS) {
    if (out[f] == null || typeof out[f] === 'string') continue
    out[f] = typeof out[f] === 'number' || typeof out[f] === 'boolean' ? String(out[f]) : ''
  }
  return out
}

// A profile record as stored: never with a password field.
export const cleanRecord = ({ password, senha, ...rest }) => rest

// Records keyed by id (what is stored under students/ and courseStudents/).
export const recordsById = list =>
  Object.fromEntries((list || []).filter(r => r && r.id != null).map(r => [String(r.id), cleanRecord(r)]))

// Firebase rejects `undefined` anywhere in a written value.
export const stripUndefined = v => (v === undefined ? null : JSON.parse(JSON.stringify(v)))

// Order-independent comparison of plain JSON values.
export function sameJson(a, b) {
  const norm = v => (Array.isArray(v) ? v.map(norm)
    : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().filter(k => v[k] !== undefined && v[k] !== null).map(k => [k, norm(v[k])]))
    : v ?? null)
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b))
}
