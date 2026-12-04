#!/usr/bin/env node
// Checks that an email/password signs in to TalkScape's Firebase Auth, using
// only the public web API key (the same call the app makes). Used to verify
// the imported canary account before importing real learners.
//   node scripts/migration/verify-login.mjs <email> <password>
const API_KEY = 'AIzaSyB95bx2d_rf6IRxGP3XM3byz-tTGDJ3xWE' // public Firebase web key (src/firebase.js)
const [email, password] = process.argv.slice(2)
if (!email || !password) { console.error('Usage: node scripts/migration/verify-login.mjs <email> <password>'); process.exit(2) }
const host = process.env.FIREBASE_AUTH_EMULATOR_HOST ? `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com` : 'https://identitytoolkit.googleapis.com'
const res = await fetch(`${host}/v1/accounts:signInWithPassword?key=${API_KEY}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email, password: password.trim(), returnSecureToken: true }),
})
const body = await res.json()
if (body.localId) { console.log(`OK — login funcionou (uid ${body.localId}).`); process.exit(0) }
console.error(`FALHOU — ${body.error?.message || res.status}`)
process.exit(1)
