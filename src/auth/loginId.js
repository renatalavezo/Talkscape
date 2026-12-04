// How a learner's login identifier becomes a Firebase Auth email.
// Pure JS: shared by the app and scripts/migration/prepare.mjs.
//
// Learners created by the teacher with a username and no email sign in with
// that username. Firebase Auth needs an email-shaped identifier, so the
// username is mapped onto this domain (TalkScape's own Firebase domain; no
// mail is ever sent there).
export const USERNAME_EMAIL_DOMAIN = 'alunos.talkscape-by-renata.firebaseapp.com'

export function usernameToEmail(username) {
  const local = Array.from(String(username).trim().toLowerCase())
    .map(ch => (/[a-z0-9._-]/.test(ch) ? ch : '~' + ch.codePointAt(0).toString(16)))
    .join('')
  return `${local}@${USERNAME_EMAIL_DOMAIN}`
}

export const isUsernameEmail = email => String(email || '').endsWith('@' + USERNAME_EMAIL_DOMAIN)

// What the learner typed in "Email ou usuário" → the Firebase Auth email.
export const loginIdToEmail = id => {
  const v = String(id || '').trim().toLowerCase()
  return v.includes('@') ? v : usernameToEmail(v)
}
