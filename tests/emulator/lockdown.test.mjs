// The emergency lockdown rules (database.rules.lockdown.json) deny everyone,
// teacher included. Loads them into the emulator, checks, then restores the
// normal rules. Run with: npm run test:rules
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { seed, ACCOUNTS, AUTH, DB, NS, dbAdmin } from './seed.mjs'

const loadRules = file => fetch(`${DB}/.settings/rules.json?ns=${NS}`, {
  method: 'PUT', headers: { Authorization: 'Bearer owner' }, body: readFileSync(file, 'utf8'),
}).then(r => { if (!r.ok) throw new Error(`rules load failed: ${r.status}`) })
const signIn = a => fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: a.email, password: a.password, returnSecureToken: true }),
}).then(r => r.json()).then(j => j.idToken)
const as = async (token, method, path, body) => (await fetch(`${DB}/${path}.json?ns=${NS}${token ? '&auth=' + token : ''}`, { method, body: body === undefined ? undefined : JSON.stringify(body) })).status

const tokens = {}
before(async () => {
  await seed()
  for (const k of ['ana', 'dora', 'teacher']) tokens[k] = await signIn(ACCOUNTS[k])
  await loadRules('database.rules.lockdown.json')
})
after(() => loadRules('database.rules.json'))

test('lockdown: nobody reads or writes anything, teacher included; data stays intact', async () => {
  const A = ACCOUNTS.ana.uid
  for (const who of [undefined, 'ana', 'dora', 'teacher']) {
    const t = who && tokens[who]
    assert.equal(await as(t, 'GET', ''), 401, `${who}: read root`)
    assert.equal(await as(t, 'GET', 'talkscape_v1'), 401, `${who}: read data`)
    assert.equal(await as(t, 'GET', `talkscape_v1/students/${A}`), 401, `${who}: read a profile`)
    assert.equal(await as(t, 'GET', `roles/${ACCOUNTS.teacher.uid}`), 401, `${who}: read a role`)
    assert.equal(await as(t, 'PUT', `talkscape_v1/users/${A}/jsd_${A}`, { x: true }), 401, `${who}: write progress`)
    assert.equal(await as(t, 'PUT', 'talkscape_v1', { wiped: true }), 401, `${who}: overwrite`)
  }
  // The Console/CLI (admin) still reaches the data, so it can be restored.
  assert.equal((await dbAdmin('GET', `talkscape_v1/students/${A}`)).name, 'Ana Teste')
})
