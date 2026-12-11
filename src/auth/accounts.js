// Account operations on Firebase Authentication.
// Who may read/write what is decided by database.rules.json on the server;
// nothing here is a security boundary on its own.
import { initializeApp, deleteApp } from 'firebase/app'
import {
  getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  signOut, updatePassword, sendPasswordResetEmail,
} from 'firebase/auth'
import { getDatabase, ref, get, set } from 'firebase/database'
import { app, auth, firebaseConfig, connectEmulators } from '../firebase'
import { ROOT } from '../data/paths'

import { loginIdToEmail, isUsernameEmail } from './loginId'
export { usernameToEmail, isUsernameEmail, loginIdToEmail, USERNAME_EMAIL_DOMAIN, canonicalUsername, usernameProblem } from './loginId'

// Passwords were always trimmed before hashing (legacy utils.checkPassword);
// keep doing it so imported passwords keep working.
const pw = p => String(p || '').trim()

export const signIn = (identifier, password) =>
  signInWithEmailAndPassword(auth, loginIdToEmail(identifier), pw(password))

export const signOutUser = () => signOut(auth)

// Works out who a signed-in user is, from data the rules let them read.
export async function resolveSession(user) {
  if (!user) return null
  const db = getDatabase(app)
  const readOr = async (path, fallback = null) => {
    try { const s = await get(ref(db, path)); return s.exists() ? s.val() : fallback }
    catch (e) { if (String(e?.message || e).toLowerCase().includes('permission')) return fallback; throw e }
  }
  const role = await readOr(`roles/${user.uid}`)
  if (role === 'teacher' || role === 'admin') return { uid: user.uid, kind: 'teacher', role, email: user.email }
  const student = await readOr(`${ROOT}/students/${user.uid}`)
  if (student) return { uid: user.uid, kind: 'student', record: student, active: student.active !== false, email: user.email }
  const course = await readOr(`${ROOT}/courseStudents/${user.uid}`)
  if (course) return { uid: user.uid, kind: 'course', record: course, active: course.active === true, email: user.email }
  return { uid: user.uid, kind: 'none', email: user.email }
}

// Creates a Firebase Auth account WITHOUT signing out the current user
// (the teacher), by using a short-lived secondary Firebase app.
// With `selfProfile`, the new user also writes their own inactive profile
// (public registration). Returns the new uid (= the learner's id).
export async function createLearnerAccount({ email, password, list, selfProfile }) {
  // Username addresses are reserved for logins the teacher creates; the rules
  // refuse a self-registered profile with one, so refuse before creating anything.
  if (selfProfile && isUsernameEmail(String(email).trim().toLowerCase())) throw Object.assign(new Error('reserved email'), { code: 'auth/invalid-email' })
  const secondary = initializeApp(firebaseConfig, `account-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`)
  connectEmulators(secondary)
  const a2 = getAuth(secondary)
  try {
    const cred = await createUserWithEmailAndPassword(a2, String(email).trim().toLowerCase(), pw(password))
    const uid = cred.user.uid
    if (selfProfile) {
      await set(ref(getDatabase(secondary), `${ROOT}/${list}/${uid}`), {
        ...selfProfile, id: uid, email: cred.user.email, active: false,
      })
    }
    return uid
  } finally {
    await signOut(a2).catch(() => {})
    await deleteApp(secondary).catch(() => {})
  }
}

export const changeOwnPassword = newPassword => updatePassword(auth.currentUser, pw(newPassword))

export const sendReset = email => sendPasswordResetEmail(auth, String(email).trim().toLowerCase())

// Friendly, non-revealing error messages.
export function authErrorMessage(err, lang = 'pt') {
  const pt = lang === 'pt'
  const code = err?.code || ''
  if (['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found', 'auth/invalid-login-credentials'].includes(code))
    return pt ? 'Email/usuário ou senha incorretos.' : 'Wrong email/username or password.'
  if (code === 'auth/invalid-email') return pt ? 'Esse email não parece válido.' : "That email doesn't look valid."
  if (code === 'auth/email-already-in-use') return pt ? 'Este email já está cadastrado.' : 'This email is already registered.'
  if (code === 'auth/weak-password') return pt ? 'A senha precisa ter pelo menos 6 caracteres.' : 'The password needs at least 6 characters.'
  if (code === 'auth/too-many-requests') return pt ? 'Muitas tentativas. Aguarde alguns minutos e tente de novo.' : 'Too many attempts. Wait a few minutes and try again.'
  if (code === 'auth/network-request-failed') return pt ? 'Sem conexão. Verifique sua internet e tente de novo.' : 'No connection. Check your internet and try again.'
  if (code === 'auth/requires-recent-login') return pt ? 'Por segurança, saia e entre novamente antes de trocar a senha.' : 'For security, sign out and back in before changing your password.'
  if (code === 'auth/user-disabled') return pt ? 'Esta conta foi desativada.' : 'This account has been disabled.'
  if (code === 'auth/operation-not-allowed') return pt ? 'Login por email ainda não está habilitado no Firebase.' : 'Email sign-in is not enabled in Firebase yet.'
  if (String(err?.message || '').toLowerCase().includes('permission'))
    return pt ? 'Você não tem permissão para esta ação.' : "You don't have permission for this action."
  return pt ? 'Algo deu errado. Tente novamente.' : 'Something went wrong. Please try again.'
}
