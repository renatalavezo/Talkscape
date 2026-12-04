import { useState, useEffect, useRef, lazy, Suspense } from 'react'
import { onValue } from 'firebase/database'
import { getRoot, dbLoad, dbSave } from './firebase'
import { TR } from './constants/translations'
import { B } from './constants/colors'
import { ir } from './constants/styles'
import { TEACHER_PASS, checkPassword, studentDbSlice, safeStudents } from './utils'
import Logo from './components/Logo'
import TeacherPass from './components/TeacherPass'
import StudentLogin from './components/StudentLogin'
import LandingPage from './components/LandingPage'
import CourseLogin from './components/CourseLogin'
import Register from './components/Register'
import PwaLayer from './pwa/PwaLayer'
import { useOnlineStatus } from './pwa/useOnlineStatus'

// The learning areas carry the full curriculum (journeys + activities, ~1 MB),
// so they are split out and only downloaded once someone signs in.
const TeacherDash = lazy(() => import('./components/TeacherDash'))
const StudentApp  = lazy(() => import('./components/StudentApp'))
const CourseApp   = lazy(() => import('./components/CourseApp'))

export default function App() {
  const [db, setDb]             = useState({})
  const [lang, setLang]         = useState('pt')
  const [view, setView]         = useState('landing')
  const [activeId, setId]       = useState(null)
  const [passVal, setPassVal]   = useState('')
  const [passErr, setPassErr]   = useState(false)
  const [loginU, setLoginU]     = useState('')
  const [loginP, setLoginP]     = useState('')
  const [loginErr, setLoginErr] = useState('')
  const [courseLoginU, setCourseLoginU] = useState('')
  const [courseLoginP, setCourseLoginP] = useState('')
  const [courseLoginErr, setCourseLoginErr] = useState('')
  const [loading, setLoading]   = useState(true)
  const [ready, setReady]       = useState(false)
  const [connErr, setConnErr]   = useState(false)
  const [loggingIn, setLoggingIn] = useState(false)
  const online = useOnlineStatus()
  // The public landing page does not need the database. We only open the
  // realtime subscription once the visitor moves on to a login/learning view,
  // so anonymous visitors don't download platform data and the landing page
  // renders instantly (and offline).
  const needsDb = view !== 'landing'
  const [dbWanted, setDbWanted] = useState(false)
  useEffect(() => { if (needsDb) setDbWanted(true) }, [needsDb])

  const saveTimer    = useRef(null)
  const isRemote     = useRef(false)
  const initialized  = useRef(false)
  const t = TR[lang]

  useEffect(() => {
    if (!dbWanted) return
    const unsub = onValue(getRoot(), snap => {
      const fresh = snap.exists() ? snap.val() : {}
      isRemote.current = true
      setDb(fresh)
      setConnErr(false)
      if (!initialized.current) {
        initialized.current = true
        setLang(fresh.lang || 'pt')
        setLoading(false)
        setReady(true)
      }
    }, err => {
      console.error('Firebase connection error', err)
      setConnErr(true)
      setLoading(false)
    })
    return () => unsub()
  }, [dbWanted])

  useEffect(() => {
    if (!ready) return
    if (isRemote.current) { isRemote.current = false; return }
    clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(async () => {
      const fresh = await dbLoad()
      await dbSave({ ...fresh, ...db, lang })
    }, 800)
    return () => clearTimeout(saveTimer.current)
  }, [db, lang, ready])

  const upDb     = patch => setDb(p => ({ ...p, ...patch }))
  const students = Array.isArray(db.students) ? db.students : Object.values(db.students || {})
  const courseStudents = Array.isArray(db.courseStudents) ? db.courseStudents : Object.values(db.courseStudents || {})
  const cadastrosPendentes = Array.isArray(db.cadastros_pendentes) ? db.cadastros_pendentes : Object.values(db.cadastros_pendentes || {})

  const doStudentLogin = async () => {
    if (loggingIn) return
    const u = loginU.trim().toLowerCase()
    const p = loginP.trim()
    if (!u) { setLoginErr(t.noAccount); return }
    setLoggingIn(true)
    try {
      // Check particular students (by username or email)
      for (const s of students) {
        const matchUser  = (s.username || '').trim().toLowerCase() === u
        const matchEmail = (s.email    || '').trim().toLowerCase() === u
        if (matchUser || matchEmail) {
          const storedPwd = db[`pwd_${s.id}`] || s.password
          if (await checkPassword(p, storedPwd)) {
            if (s.active === false) { setLoginErr(lang === 'pt' ? 'Seu acesso ainda não foi liberado. Aguarde o contato de Teacher Renata.' : 'Your access is not active yet. Teacher Renata will reach out soon.'); return }
            setId(s.id); setView('student'); setLoginErr(''); return
          }
        }
      }
      // Check course students
      for (const cs of courseStudents) {
        if ((cs.email || '').trim().toLowerCase() === u) {
          if (await checkPassword(p, cs.password)) {
            if (!cs.active) { setLoginErr('Seu acesso ainda não foi liberado. Aguarde a confirmação do pagamento.'); return }
            setId(cs.id); setView('course'); setLoginErr(''); return
          }
        }
      }
      setLoginErr(t.wrongLogin)
    } finally {
      setLoggingIn(false)
    }
  }

  const doCourseLogin = async () => {
    if (loggingIn) return
    const u = courseLoginU.trim().toLowerCase()
    const p = courseLoginP.trim()
    if (!u) { setCourseLoginErr('Preencha seu email.'); return }
    setLoggingIn(true)
    try {
      for (const s of courseStudents) {
        if ((s.email || '').trim().toLowerCase() === u) {
          const storedPwd = db[`pwd_${s.id}`] || s.password
          if (await checkPassword(p, storedPwd)) {
            if (!s.active) { setCourseLoginErr('Seu acesso ainda não foi liberado. Aguarde a confirmação do pagamento.'); return }
            setId(s.id); setView('course'); setCourseLoginErr(''); return
          }
        }
      }
      setCourseLoginErr('Email ou senha incorretos.')
    } finally {
      setLoggingIn(false)
    }
  }

  const backToLanding = () => { setView('landing'); setLoginErr(''); setCourseLoginErr('') }

  if (needsDb && (loading || (connErr && !ready))) return (
    <>
    <PwaLayer lang={lang} view={view} />
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: `linear-gradient(145deg,${B.marrom},${B.laranja} 55%,${B.rosa})`, padding: 24, textAlign: 'center' }}>
      <Logo h={60} contrast />
      <div style={{ marginTop: 28, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
        {(connErr || !online)
          ? <>
              <p style={{ ...ir(500, 14), color: '#fff', maxWidth: 320 }}>
                {!online
                  ? (lang === 'pt' ? 'Você está sem internet. Para entrar na sua área é preciso estar conectada — tente de novo quando a conexão voltar.' : "You're offline. Signing in needs a connection — try again once you're back online.")
                  : t.connError}
              </p>
              <button onClick={backToLanding} style={{ marginTop: 8, background: '#fff', color: B.marrom, border: 'none', borderRadius: 11, padding: '10px 20px', fontWeight: 700, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' }}>
                {lang === 'pt' ? '← Voltar ao início' : '← Back to home'}
              </button>
            </>
          : <>
              <div style={{ width: 36, height: 36, border: '4px solid rgba(255,255,255,0.3)', borderTop: '4px solid #fff', borderRadius: '50%', animation: 'spin 0.9s linear infinite' }} />
              <p style={{ ...ir(500, 14), color: 'rgba(255,255,255,0.8)' }}>{t.loading}</p>
            </>
        }
      </div>
    </div>
    </>
  )

  // Slice of db with only the logged-in student's own keys — no other students' data
  const studentSlice = activeId ? studentDbSlice(db, activeId) : {}

  const viewFallback = (
    <div role="status" aria-live="polite" style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#F9F1E9' }}>
      <div style={{ width: 32, height: 32, border: '3px solid #E3CBB0', borderTop: '3px solid #924325', borderRadius: '50%', animation: 'spin 0.9s linear infinite' }} />
    </div>
  )

  return (
    <>
      <PwaLayer lang={lang} view={view} />
      <Suspense fallback={viewFallback}>
      {view === 'landing'  && <LandingPage onStudent={() => setView('s-login')} onCourse={() => setView('c-login')} onTeacher={() => setView('t-pass')} />}
      {view === 't-pass'   && <TeacherPass t={t} val={passVal} setVal={setPassVal} err={passErr} onSubmit={() => { if (passVal === (db.teacherPass || TEACHER_PASS)) { setView('teacher'); setPassErr(false) } else setPassErr(true) }} onBack={() => { setView('landing'); setPassVal(''); setPassErr(false) }} />}
      {view === 'teacher'  && <TeacherDash t={t} lang={lang} setLang={setLang} students={students} courseStudents={courseStudents} cadastrosPendentes={cadastrosPendentes} db={db} upDb={upDb} onPreview={id => { setId(id); setView('preview') }} onPreviewCourse={id => { setId(id); setView('course-preview') }} onLogout={() => setView('landing')} />}
      {view === 's-login'  && <StudentLogin t={t} lang={lang} setLang={setLang} u={loginU} setU={setLoginU} p={loginP} setP={setLoginP} err={loginErr} busy={loggingIn} onLogin={doStudentLogin} onBack={() => { setView('landing'); setLoginErr('') }} onRegister={() => setView('register')} />}
      {view === 'register' && <Register lang={lang} onBack={() => setView('s-login')} students={students} upDb={upDb} />}
      {(view === 'student' || view === 'preview') && <StudentApp t={t} lang={lang} setLang={setLang} sid={activeId} students={safeStudents(students)} db={view === 'preview' ? db : studentSlice} upDb={upDb} isPreview={view === 'preview'} onBack={() => setView(view === 'preview' ? 'teacher' : 'landing')} />}
      {view === 'c-login'  && <CourseLogin lang={lang} u={courseLoginU} setU={setCourseLoginU} p={courseLoginP} setP={setCourseLoginP} err={courseLoginErr} busy={loggingIn} onLogin={doCourseLogin} onBack={() => { setView('landing'); setCourseLoginErr('') }} />}
      {view === 'course'         && <CourseApp lang={lang} sid={activeId} courseStudents={safeStudents(courseStudents)} db={studentSlice} upDb={upDb} onLogout={() => setView('landing')} />}
      {view === 'course-preview' && <CourseApp lang={lang} sid={activeId} courseStudents={safeStudents(courseStudents)} db={db} upDb={upDb} onLogout={() => setView('teacher')} />}
      </Suspense>
    </>
  )
}
