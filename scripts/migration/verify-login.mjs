#!/usr/bin/env node
// Checks that email/password pairs sign in to TalkScape's Firebase Auth, using
// only the public web API key (the same call the app makes, with the same
// trimming). Used to verify the imported canary accounts before importing
// real learners. It reads nothing else and writes nothing.
//   node scripts/migration/verify-login.mjs <email> <password>
//   node scripts/migration/verify-login.mjs --file migration-output/canary-logins.json
// Rehearsal project: FIREBASE_API_KEY=<that project's public web key> node ...
const API_KEY = process.env.FIREBASE_API_KEY || 'AIzaSyB95bx2d_rf6IRxGP3XM3byz-tTGDJ3xWE' // public Firebase web key (src/firebase.js)
import { readFileSync } from 'node:fs'

const args = process.argv.slice(2)
let logins
if (args[0] === '--file' && args[1]) logins = JSON.parse(readFileSync(args[1], 'utf8'))
else if (args.length === 2) logins = [{ email: args[0], password: args[1], what: 'login' }]
else { console.error('Usage: verify-login.mjs <email> <password> | --file canary-logins.json'); process.exit(2) }

const host = process.env.FIREBASE_AUTH_EMULATOR_HOST ? `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com` : 'https://identitytoolkit.googleapis.com'
let failed = 0
for (const { email, password, what } of logins) {
  const res = await fetch(`${host}/v1/accounts:signInWithPassword?key=${API_KEY}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: String(password).trim(), returnSecureToken: true }),
  })
  const body = await res.json()
  if (body.localId) console.log(`OK      — ${what} (${email})`)
  else { failed++; console.log(`FALHOU  — ${what} (${email}): ${body.error?.message || res.status}`) }
}
console.log(failed ? `\n${failed} de ${logins.length} falharam. NÃO importe as contas reais.` : `\nTodos os ${logins.length} logins funcionaram.`)
process.exit(failed ? 1 : 0)
