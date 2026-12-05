#!/usr/bin/env node
// Checks that email/password pairs sign in to TalkScape's Firebase Auth, using
// only the public web API key (the same call the app makes, with the same
// trimming). Used to verify the imported canary accounts before importing
// real learners. It reads nothing else and writes nothing.
//   node scripts/migration/verify-login.mjs <email> <password>
//   node scripts/migration/verify-login.mjs --file migration-output/canary-logins.json
// FIREBASE_API_KEY is REQUIRED (no default): the project is always chosen
// explicitly, so a forgotten variable never sends a login to production.
// Each line shows the project that answered. Entries may have `typed` (what
// the learner types: email or username) instead of `email`.
import { readFileSync } from 'node:fs'
import { loginIdToEmail } from '../../src/auth/loginId.js'
const API_KEY = process.env.FIREBASE_API_KEY
if (!API_KEY) { console.error('Defina FIREBASE_API_KEY com a chave web pública do projeto que você quer testar (ensaio: a de .env.ensaio; produção: a de src/firebase.js).'); process.exit(2) }

const args = process.argv.slice(2)
let logins
if (args[0] === '--file' && args[1]) logins = JSON.parse(readFileSync(args[1], 'utf8'))
else if (args.length === 2) logins = [{ email: args[0], password: args[1], what: 'login' }]
else { console.error('Usage: verify-login.mjs <email> <password> | --file canary-logins.json'); process.exit(2) }

const host = process.env.FIREBASE_AUTH_EMULATOR_HOST ? `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com` : 'https://identitytoolkit.googleapis.com'
let failed = 0
for (const entry of logins) {
  const { password, what } = entry
  const email = loginIdToEmail(entry.typed || entry.email)
  const res = await fetch(`${host}/v1/accounts:signInWithPassword?key=${API_KEY}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: String(password).trim(), returnSecureToken: true }),
  })
  const body = await res.json()
  const aud = body.idToken ? JSON.parse(Buffer.from(body.idToken.split('.')[1], 'base64url').toString('utf8')).aud : ''
  if (body.localId) console.log(`OK      — ${what} (projeto ${aud})`)
  else { failed++; console.log(`FALHOU  — ${what}: ${body.error?.message || res.status}`) }
}
console.log(failed ? `\n${failed} de ${logins.length} falharam. NÃO importe as contas reais.` : `\nTodos os ${logins.length} logins funcionaram.`)
process.exit(failed ? 1 : 0)
