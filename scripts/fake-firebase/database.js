// Test double for 'firebase/database' (used only by scripts/e2e-site.mjs).
// One in-memory tree, persisted in localStorage so it survives reloads, and
// normalised like the Realtime Database does: null/undefined values and empty
// objects/arrays are dropped on write.
const KEY = '__fakeFirebase'
function normalize(v) {
  if (v === null || v === undefined) return undefined
  if (Array.isArray(v)) {
    const out = v.map(normalize)
    return out.some(x => x !== undefined) ? out.map(x => (x === undefined ? null : x)) : undefined
  }
  if (typeof v === 'object') {
    const out = {}
    for (const [k, x] of Object.entries(v)) { const n = normalize(x); if (n !== undefined) out[k] = n }
    return Object.keys(out).length ? out : undefined
  }
  return v
}
let tree
try { tree = JSON.parse(localStorage.getItem(KEY)) } catch { tree = null }
if (!tree) tree = normalize(window.__seed || {}) || {}
const listeners = new Set()
const snap = () => ({ exists: () => Object.keys(tree).length > 0, val: () => JSON.parse(JSON.stringify(tree)) })
window.__fakeDb = () => JSON.parse(JSON.stringify(tree))
export const getDatabase = () => ({})
export const ref = () => ({})
// Simulated network latency (ms), like the real database: window.__fbLatency
const wait = () => new Promise(r => setTimeout(r, window.__fbLatency || 0))
export const get = async () => { await wait(); return snap() }
export const set = async (_r, data) => {
  await wait()
  tree = normalize(data) || {}
  localStorage.setItem(KEY, JSON.stringify(tree))
  setTimeout(() => listeners.forEach(cb => cb(snap())), window.__fbLatency || 0)
}
export const onValue = (_r, cb) => { listeners.add(cb); setTimeout(() => cb(snap()), 0); return () => listeners.delete(cb) }
