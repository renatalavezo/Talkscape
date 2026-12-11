// Live TalkScape data for the signed-in user, in the flat shape the UI uses.
//
//  mode 'teacher' → subscribes to the whole platform node (rules allow it).
//  mode 'learner' → subscribes only to the learner's own profile, own data and
//                   teacher-edited content (anything else is denied by rules).
//
// upDb(patch) updates the screen immediately and saves only the changed keys,
// each to its own database path, after a short debounce. Nothing ever
// overwrites the whole database.
import { useCallback, useEffect, useRef, useState } from 'react'
import { onValue, update } from 'firebase/database'
import { dbRef, getRoot } from '../firebase'
import { ROOT, RECORD_LISTS, flatten, pathForKey, recordsById, stripUndefined, sameJson, safeRecord } from './paths'

const SAVE_DEBOUNCE_MS = 800
const isPermissionError = e => String(e?.code || e?.message || e).toLowerCase().includes('permission')

export function useRealtimeData(mode, uid) {
  const [db, setDb] = useState({})
  const [ready, setReady] = useState(false)
  const [error, setError] = useState(null)       // subscription error (e.g. no access)
  const [saveError, setSaveError] = useState(null)

  const localRef = useRef({})          // latest local state (includes unsaved edits)
  const dirtyRef = useRef(new Set())   // keys changed locally, not yet sent
  const serverRecordsRef = useRef({})  // last server copy of students/courseStudents, by id
  const timerRef = useRef(null)
  const idsRef = useRef([])

  const publish = fresh => {
    // Keep unsaved local edits on top of whatever the server just sent.
    for (const k of dirtyRef.current) fresh[k] = localRef.current[k]
    localRef.current = fresh
    idsRef.current = mode === 'teacher'
      ? [...(fresh.students || []), ...(fresh.courseStudents || [])].map(s => String(s.id))
      : [String(uid)]
    setDb(fresh)
  }

  useEffect(() => {
    setDb({}); setReady(false); setError(null); setSaveError(null)
    localRef.current = {}; dirtyRef.current = new Set(); serverRecordsRef.current = {}
    if (!mode || !uid) return

    const onErr = err => { console.error('Realtime Database error', err); setError(err); setReady(true) }

    if (mode === 'teacher') {
      return onValue(getRoot(), snap => {
        const tree = snap.val() || {}
        serverRecordsRef.current = Object.fromEntries(RECORD_LISTS.map(l => [l, tree[l] || {}]))
        publish(flatten(tree))
        setError(null)
        setReady(true)
      }, onErr)
    }

    // Learner: four narrow subscriptions, combined.
    const parts = { users: undefined, content: undefined, students: undefined, courseStudents: undefined }
    const combine = () => {
      if (Object.values(parts).some(v => v === undefined)) return // wait for all first values
      publish({
        ...flatten({ users: { [uid]: parts.users || {} } }),
        ...(parts.content || {}),
        students: parts.students ? [safeRecord(parts.students)] : [],
        courseStudents: parts.courseStudents ? [safeRecord(parts.courseStudents)] : [],
      })
      setReady(true)
    }
    const listen = (key, path) => onValue(dbRef(path), s => { parts[key] = s.val(); combine() }, err => {
      // Content is denied while access is inactive: that just means "no content".
      if (isPermissionError(err) && key === 'content') { parts.content = null; combine(); return }
      onErr(err)
    })
    const unsubs = [
      listen('users', `${ROOT}/users/${uid}`),
      listen('content', `${ROOT}/content`),
      listen('students', `${ROOT}/students/${uid}`),
      listen('courseStudents', `${ROOT}/courseStudents/${uid}`),
    ]
    return () => unsubs.forEach(u => u())
  }, [mode, uid]) // eslint-disable-line react-hooks/exhaustive-deps

  const flush = useCallback(async () => {
    clearTimeout(timerRef.current)
    const keys = [...dirtyRef.current]
    if (!keys.length || !mode) return
    dirtyRef.current = new Set()
    const local = localRef.current
    const updates = {}
    for (const key of keys) {
      if (RECORD_LISTS.includes(key)) {
        if (mode !== 'teacher') continue // learners never rewrite profile lists
        // Write only the profiles that changed, so a concurrent registration isn't lost.
        const next = recordsById(local[key])
        const prev = serverRecordsRef.current[key] || {}
        for (const [id, rec] of Object.entries(next)) {
          if (!sameJson(rec, prev[id])) updates[`${key}/${id}`] = stripUndefined(rec)
        }
        for (const id of Object.keys(prev)) if (!(id in next)) updates[`${key}/${id}`] = null
        continue
      }
      const path = pathForKey(key, idsRef.current)
      if (path) updates[path] = stripUndefined(local[key] ?? null)
    }
    if (!Object.keys(updates).length) return
    try {
      await update(getRoot(), updates)
      setSaveError(null)
    } catch (e) {
      // The server rejected the write; the SDK restores the server state.
      console.error('Save rejected', e)
      setSaveError(e)
    }
  }, [mode])

  const upDb = useCallback(patch => {
    setDb(prev => {
      const next = { ...prev, ...patch }
      localRef.current = next
      return next
    })
    Object.keys(patch).forEach(k => dirtyRef.current.add(k))
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(flush, SAVE_DEBOUNCE_MS)
  }, [flush])

  // Don't lose the last edit when the app is backgrounded or closed.
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === 'hidden') flush() }
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', flush)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', flush)
    }
  }, [flush])

  return { db, upDb, ready, error, saveError, flush }
}
