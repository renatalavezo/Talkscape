import { useState, useEffect, lazy, Suspense } from 'react'
import { onAuthStateChanged } from 'firebase/auth'
import { auth } from './firebase'
import { TR } from './constants/translations'
import { B } from './constants/colors'
import { ir } from './constants/styles'
import { safeStudents } from './utils'
import {
  signIn, signOutUser, resolveSession, authErrorMessage,
  changeOwnPassword, createLearnerAccount, sendReset, isUsernameEmail,
} from './auth/accounts'
import { useRealtimeData } from './data/useRealtimeData'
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

const DATA_VIEWS = new Set(['student', 'preview', 'course', 'course-preview', 'teacher'])
const LANG_KEY = 'ts_lang'
const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true

export default function App() {
  const [lang, setLangState] = useState(() => { try { return localStorage.getItem(LANG_KEY) || 'pt' } catch { return 'pt' } })
  const setLang = l => { setLangState(l); try { localStorage.setItem(LANG_KEY, l) } catch { /* private mode */ } }
  const [view, setView]         = useState('landing')
  const [activeId, setId]       = useState(null)
  const [session, setSession]   = useState(null)   // { uid, kind: 'teacher'|'student'|'course'|'none', record?, active? }
  const [authReady, setAuthReady] = useState(false)
  const [teacherEmail, setTeacherEmail] = useState('')
  const [teacherPass, setTeacherPass]   = useState('')
  const [teacherErr, setTeacherErr]     = useState('')
  const [loginU, setLoginU]     = useState('')
  const [loginP, setLoginP]     = useState('')
  const [loginErr, setLoginErr] = useState('')
  const [loginInfo, setLoginInfo] = useState('')
  const [courseLoginU, setCourseLoginU] = useState('')
  const [courseLoginP, setCourseLoginP] = useState('')
  const [courseLoginErr, setCourseLoginErr] = useState('')
  const [loggingIn, setLoggingIn] = useState(false)
  const online = useOnlineStatus()
  const t = TR[lang]
  const pt = lang === 'pt'

  // Data subscription is scoped to who is signed in; nothing for visitors.
  const dataMode = session?.kind === 'teacher' ? 'teacher'
    : (session?.kind === 'student' || session?.kind === 'course') && session.active ? 'learner' : null
  const { db, upDb, ready, error: dataError, saveError, flush } = useRealtimeData(dataMode, session?.uid)

  const viewFor = s => (s.kind === 'teacher' ? 'teacher' : s.kind === 'course' ? 'course' : 'student')
  const enterArea = s => { setSession(s); setId(s.uid); setView(viewFor(s)) }

  // Restore a saved Firebase session (Auth keeps it on this device).
  useEffect(() => onAuthStateChanged(auth, async user => {
    if (!user) { setSession(null); setAuthReady(true); return }
    try {
      const s = await resolveSession(user)
      const usable = s.kind === 'teacher' || ((s.kind === 'student' || s.kind === 'course') && s.active)
      if (usable) {
        setSession(s)
        // The installed app opens straight into the signed-in area.
        if (isStandalone()) { setId(s.uid); setView(v => (v === 'landing' ? viewFor(s) : v)) }
      } else {
        setSession(null)
      }
    } catch (e) {
      console.error('Could not restore session', e)
    } finally {
      setAuthReady(true)
    }
  }), [])

  const inactiveMsg = kind => kind === 'course'
    ? (pt ? 'Seu acesso ainda não foi liberado. Aguarde a confirmação do pagamento.' : 'Your access is not active yet. We will confirm your payment soon.')
    : (pt ? 'Seu acesso ainda não foi liberado. Aguarde o contato de Teacher Renata.' : 'Your access is not active yet. Teacher Renata will reach out soon.')
  const noProfileMsg = pt ? 'Não encontramos um cadastro de aluna para esta conta.' : "We couldn't find a learner profile for this account."

  // Shared sign-in: authenticate with Firebase, then check the role the server holds.
  const doSignIn = async ({ id, pass, setErr, allow }) => {
    if (loggingIn) return
    if (!String(id).trim() || !String(pass).trim()) { setErr(pt ? 'Preencha email/usuário e senha.' : 'Fill in email/username and password.'); return }
    setLoggingIn(true); setErr(''); setLoginInfo('')
    try {
      const cred = await signIn(id, pass)
      const s = await resolveSession(cred.user)
      if (!allow.includes(s.kind)) {
        await signOutUser()
        setErr(s.kind === 'none' ? noProfileMsg
          : allow.includes('teacher') ? (pt ? 'Esta conta não tem acesso de professora.' : 'This account has no teacher access.')
          : noProfileMsg)
        return
      }
      if (s.kind !== 'teacher' && !s.active) { await signOutUser(); setErr(inactiveMsg(s.kind)); return }
      enterArea(s)
      setLoginP(''); setCourseLoginP(''); setTeacherPass('')
    } catch (e) {
      setErr(authErrorMessage(e, lang))
    } finally {
      setLoggingIn(false)
    }
  }

  const doStudentLogin = () => doSignIn({ id: loginU, pass: loginP, setErr: setLoginErr, allow: ['student', 'course', 'teacher'] })
  const doCourseLogin  = () => doSignIn({ id: courseLoginU, pass: courseLoginP, setErr: setCourseLoginErr, allow: ['course'] })
  const doTeacherLogin = () => doSignIn({ id: teacherEmail, pass: teacherPass, setErr: setTeacherErr, allow: ['teacher'] })

  const doForgot = async (identifier, setErr) => {
    const v = String(identifier || '').trim().toLowerCase()
    setErr(''); setLoginInfo('')
    if (!v.includes('@') || isUsernameEmail(v)) {
      setErr(pt ? 'Digite o email da sua conta para receber o link. Se você entra com usuário, fale com Teacher Renata.' : 'Type your account email to get the link. If you sign in with a username, talk to Teacher Renata.')
      return
    }
    try { await sendReset(v) } catch (e) { if (e?.code === 'auth/network-request-failed') { setErr(authErrorMessage(e, lang)); return } }
    // Same message whether or not the email exists (no account enumeration).
    setLoginInfo(pt ? 'Se houver uma conta com esse email, enviamos um link para criar uma nova senha.' : "If an account exists for that email, we've sent a link to set a new password.")
  }

  const logout = async () => {
    await flush()
    await signOutUser()
    setSession(null); setId(null); setView('landing')
  }

  // Public entry points skip the form when this device is already signed in.
  // Until Firebase has restored a saved session, remember the tap and act once it has.
  const [pendingEntry, setPendingEntry] = useState(null)
  const entry = {
    student: () => (session && session.kind !== 'teacher' ? enterArea(session) : setView('s-login')),
    teacher: () => (session?.kind === 'teacher' ? enterArea(session) : setView('t-pass')),
    course:  () => (session?.kind === 'course' ? enterArea(session) : setView('c-login')),
  }
  const go = kind => (authReady ? entry[kind]() : setPendingEntry(kind))
  useEffect(() => {
    if (authReady && pendingEntry) { const k = pendingEntry; setPendingEntry(null); entry[k]() }
  }, [authReady, pendingEntry]) // eslint-disable-line react-hooks/exhaustive-deps
  const goStudent = () => go('student')
  const goTeacher = () => go('teacher')
  const goCourse  = () => go('course')
  const backToLanding = () => { setView('landing'); setLoginErr(''); setCourseLoginErr(''); setTeacherErr(''); setLoginInfo('') }

  const students       = Array.isArray(db.students) ? db.students : Object.values(db.students || {})
  const courseStudents = Array.isArray(db.courseStudents) ? db.courseStudents : Object.values(db.courseStudents || {})
  const cadastrosPendentes = Array.isArray(db.cadastros_pendentes) ? db.cadastros_pendentes : Object.values(db.cadastros_pendentes || {})

  // A data view without a usable session (e.g. signed out elsewhere) returns home.
  useEffect(() => {
    if (!authReady) return
    if (DATA_VIEWS.has(view) && !dataMode) setView('landing')
    if ((view === 'teacher' || view === 'preview' || view === 'course-preview') && session?.kind !== 'teacher') setView('landing')
  }, [authReady, view, dataMode, session])

  const needsData = DATA_VIEWS.has(view)
  if (needsData && (!ready || (dataError && !Object.keys(db).length))) return (
    <>
    <PwaLayer lang={lang} view={view} />
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: `linear-gradient(145deg,${B.marrom},${B.laranja} 55%,${B.rosa})`, padding: 24, textAlign: 'center' }}>
      <Logo h={60} contrast />
      <div style={{ marginTop: 28, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
        {(dataError || !online)
          ? <>
              <p style={{ ...ir(500, 14), color: '#fff', maxWidth: 320 }}>
                {!online
                  ? (pt ? 'Você está sem internet. Para abrir sua área é preciso estar conectada — tente de novo quando a conexão voltar.' : "You're offline. Opening your area needs a connection — try again once you're back online.")
                  : t.connError}
              </p>
              <button onClick={backToLanding} style={{ marginTop: 8, background: '#fff', color: B.marrom, border: 'none', borderRadius: 11, padding: '10px 20px', fontWeight: 700, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' }}>
                {pt ? '← Voltar ao início' : '← Back to home'}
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

  const viewFallback = (
    <div role="status" aria-live="polite" style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#F9F1E9' }}>
      <div style={{ width: 32, height: 32, border: '3px solid #E3CBB0', borderTop: '3px solid #924325', borderRadius: '50%', animation: 'spin 0.9s linear infinite' }} />
    </div>
  )

  const changePassword = async newPwd => {
    try { await changeOwnPassword(newPwd); return null } catch (e) { return authErrorMessage(e, lang) }
  }

  return (
    <>
      <PwaLayer lang={lang} view={view} />
      {saveError && DATA_VIEWS.has(view) && (
        <div role="alert" style={{ position: 'fixed', top: 12, left: '50%', transform: 'translateX(-50%)', zIndex: 350, background: '#7F2A2F', color: '#fff', borderRadius: 12, padding: '9px 16px', fontSize: 13, fontFamily: "'Hanken Grotesk',sans-serif", boxShadow: '0 8px 24px rgba(0,0,0,.2)', maxWidth: '92vw' }}>
          {pt ? 'Não foi possível salvar a última alteração.' : "Your last change couldn't be saved."}
        </div>
      )}
      <Suspense fallback={viewFallback}>
      {view === 'landing'  && <LandingPage onStudent={goStudent} onCourse={goCourse} onTeacher={goTeacher} />}
      {view === 't-pass'   && <TeacherPass lang={lang} email={teacherEmail} setEmail={setTeacherEmail} pass={teacherPass} setPass={setTeacherPass} err={teacherErr} busy={loggingIn} onSubmit={doTeacherLogin} onBack={backToLanding} />}
      {view === 'teacher'  && <TeacherDash t={t} lang={lang} setLang={setLang} students={students} courseStudents={courseStudents} cadastrosPendentes={cadastrosPendentes} db={db} upDb={upDb}
                                onPreview={id => { setId(id); setView('preview') }} onPreviewCourse={id => { setId(id); setView('course-preview') }} onLogout={logout}
                                onChangeOwnPassword={changePassword}
                                createAccount={async opts => { try { return { uid: await createLearnerAccount(opts) } } catch (e) { return { error: authErrorMessage(e, lang) } } }} />}
      {view === 's-login'  && <StudentLogin t={t} lang={lang} setLang={setLang} u={loginU} setU={setLoginU} p={loginP} setP={setLoginP} err={loginErr} info={loginInfo} busy={loggingIn} onLogin={doStudentLogin} onForgot={() => doForgot(loginU, setLoginErr)} onBack={backToLanding} onRegister={() => setView('register')} />}
      {view === 'register' && <Register lang={lang} onBack={() => setView('s-login')} />}
      {(view === 'student' || view === 'preview') && <StudentApp t={t} lang={lang} setLang={setLang} sid={activeId} students={safeStudents(students)} db={db} upDb={upDb} isPreview={view === 'preview'} onChangePassword={view === 'student' ? changePassword : undefined} onBack={view === 'preview' ? () => setView('teacher') : logout} />}
      {view === 'c-login'  && <CourseLogin lang={lang} u={courseLoginU} setU={setCourseLoginU} p={courseLoginP} setP={setCourseLoginP} err={courseLoginErr} info={loginInfo} busy={loggingIn} onLogin={doCourseLogin} onForgot={() => doForgot(courseLoginU, setCourseLoginErr)} onBack={backToLanding} />}
      {view === 'course'         && <CourseApp lang={lang} sid={activeId} courseStudents={safeStudents(courseStudents)} db={db} upDb={upDb} onChangePassword={changePassword} onLogout={logout} />}
      {view === 'course-preview' && <CourseApp lang={lang} sid={activeId} courseStudents={safeStudents(courseStudents)} db={db} upDb={upDb} onLogout={() => setView('teacher')} />}
      </Suspense>
    </>
  )
}
