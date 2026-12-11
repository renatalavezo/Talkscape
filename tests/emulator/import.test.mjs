// Interrupted and resumed account import, with FAKE data, in the Auth
// emulator. Proves the procedure (auth:export → auth-plan → import only the
// missing accounts) never touches accounts that already exist, so a password
// a learner changed in between survives. Run with: npm run test:rules
//
// Limits: the emulator ignores hash algorithms (accounts are created with raw
// passwords here), and its handling of an existing uid ("can not overwrite")
// may differ from production. That is why the procedure never re-imports an
// existing account, and why this must also be rehearsed in a real project.
import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AUTH, PROJECT } from './seed.mjs'

const admin = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }
const dir = mkdtempSync(join(tmpdir(), 'ts-import-'))
const call = (path, body) => fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/${path}`, { method: 'POST', headers: admin, body: JSON.stringify(body) }).then(r => r.json())
const importUsers = users => call(`projects/${PROJECT}/accounts:batchCreate`, { users: users.map(u => ({ localId: u.localId, email: u.email, rawPassword: `orig-${u.localId}` })) })
const exportUsers = async () => {
  const j = await call(`projects/${PROJECT}/accounts:query`, { returnUserInfo: true })
  const f = join(dir, `auth-export-${Date.now()}.json`)
  writeFileSync(f, JSON.stringify({ users: (j.userInfo || []).map(u => ({ localId: u.localId, email: u.email })) }))
  return f
}
const signIn = (email, password) => fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }),
}).then(r => r.json())
const plan = exportFile => spawnSync('node', ['scripts/migration/auth-plan.mjs', exportFile, join(dir, 'auth-import.json')], { encoding: 'utf8' })

let all
before(async () => {
  execFileSync('node', ['scripts/migration/prepare.mjs', 'tests/fixtures/legacy-export.json', dir], { stdio: 'ignore' })
  all = JSON.parse(readFileSync(join(dir, 'auth-import.json'), 'utf8')).users
  await fetch(`${AUTH}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' })
  await call(`projects/${PROJECT}/accounts`, { localId: 'renata-uid', email: 'renata@example.com', password: 'professoraForte1' })
})

test('interrupted import is resumed without touching imported accounts; changed passwords survive', async () => {
  // 1st attempt stops after 2 accounts
  assert.deepEqual((await importUsers(all.slice(0, 2))).error ?? [], [])
  // meanwhile the first learner changes her password
  const first = all[0]
  const s = await signIn(first.email, `orig-${first.localId}`)
  assert.ok(s.idToken, 'imported account signs in')
  const up = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:update?key=fake`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: s.idToken, password: 'trocada-pela-aluna', returnSecureToken: true }),
  }).then(r => r.json())
  assert.ok(up.localId, 'password change failed')
  // resume: export → plan → import only the missing ones
  const r = plan(await exportUsers())
  assert.equal(r.status, 0, r.stdout)
  const todo = JSON.parse(readFileSync(join(dir, 'to-import.json'), 'utf8')).users
  assert.deepEqual(todo.map(u => u.localId).sort(), all.slice(2).map(u => u.localId).sort())
  assert.ok(!todo.some(u => u.localId === first.localId), 'existing account would be re-imported')
  assert.deepEqual((await importUsers(todo)).error ?? [], [])
  // her changed password still works; the original no longer does
  assert.ok((await signIn(first.email, 'trocada-pela-aluna')).idToken, 'changed password lost')
  assert.ok(!(await signIn(first.email, `orig-${first.localId}`)).idToken, 'original password came back')
  // a 3rd run finds nothing to do
  const again = plan(await exportUsers())
  assert.match(again.stdout, /Importação completa/)
  assert.equal(JSON.parse(readFileSync(join(dir, 'to-import.json'), 'utf8')).users.length, 0)
})

test('emulator check: a blind re-import of an existing uid is refused here (production must be rehearsed)', async () => {
  const res = await importUsers(all.slice(0, 1))
  assert.match(JSON.stringify(res.error), /can not overwrite/)
})

test('an account squatting a learner\'s login blocks the plan, and nothing is written', async () => {
  await fetch(`${AUTH}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' })
  await call(`projects/${PROJECT}/accounts`, { localId: 'intrusa', email: all[1].email, password: 'qualquer1' })
  writeFileSync(join(dir, 'to-import.json'), 'stale')
  const r = plan(await exportUsers())
  assert.equal(r.status, 1)
  assert.match(r.stdout, /já pertence a outra conta/)
  assert.equal(readFileSync(join(dir, 'to-import.json'), 'utf8'), 'stale', 'plan must not write when blocked')
})
