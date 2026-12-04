// How a learner's login identifier becomes a Firebase Auth email.
// Pure JS: shared by the app and scripts/migration/prepare.mjs.
//
// Learners created by the teacher with a username and no email sign in with
// that username. Firebase Auth needs an email-shaped identifier, so the
// username is mapped onto this domain (TalkScape's own Firebase domain; no
// mail is ever sent there). The mapping is computed in the browser: there is
// no lookup table, so it can never reveal anyone's real email.
export const USERNAME_EMAIL_DOMAIN = 'alunos.talkscape-by-renata.firebaseapp.com'

// The username as the old app compared it (trim + lower case), plus Unicode
// NFC, so "joão" typed on any device (composed or decomposed) is one username.
export const canonicalUsername = username =>
  String(username ?? '').trim().normalize('NFC').toLowerCase().normalize('NFC')

// Canonical username → email local part. Injective (two different canonical
// usernames never give the same address):
//  - a-z, 0-9, "_" and "-" are kept;
//  - "." is kept only where an email allows it (not first, not last, not
//    after another kept "."); elsewhere it is escaped;
//  - every other character, "~" included, becomes "~" + EXACTLY 6 hex digits
//    of its code point (fixed width, so escapes can't be read two ways).
const escape = ch => '~' + ch.codePointAt(0).toString(16).padStart(6, '0')
export function usernameToEmail(username) {
  const chars = Array.from(canonicalUsername(username))
  let local = ''
  chars.forEach((ch, i) => {
    if (/[a-z0-9_-]/.test(ch)) local += ch
    else if (ch === '.' && i > 0 && i < chars.length - 1 && !local.endsWith('.')) local += ch
    else local += escape(ch)
  })
  return `${local}@${USERNAME_EMAIL_DOMAIN}`
}

export const isUsernameEmail = email => String(email || '').trim().toLowerCase().endsWith('@' + USERNAME_EMAIL_DOMAIN)

// What the learner typed in "Email ou usuário" → the Firebase Auth email.
// Anything with "@" is an email; a username can't contain "@".
export const loginIdToEmail = id => {
  const v = String(id || '').trim()
  return v.includes('@') ? v.toLowerCase() : usernameToEmail(v)
}

// Why a username can't be used as a login (null = fine). Used by the teacher
// form and by the migration report.
export function usernameProblem(username) {
  const c = canonicalUsername(username)
  if (!c) return 'empty'
  if (c.includes('@')) return 'at-sign'
  if (usernameToEmail(c).split('@')[0].length > 64) return 'too-long'
  return null
}
