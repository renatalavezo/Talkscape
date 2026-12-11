// Security Rules tests against the Firebase emulators (database.rules.json).
// Run: npm run test:rules   (starts the emulators, seeds fake data, runs this)
import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { seed, ACCOUNTS, AUTH, DB, NS, dbAdmin } from './seed.mjs'

const tokens = {}
async function signIn(email, password) {
  const r = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }),
  })
  const j = await r.json()
  if (!j.idToken) throw new Error(`sign-in failed for ${email}: ${JSON.stringify(j)}`)
  return j
}
async function signUp(email, password) {
  const r = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }),
  })
  return r.json()
}
// Returns the HTTP status of a request made as `who` (undefined = anonymous).
async function as(who, method, path, body) {
  const token = who === undefined ? undefined : (tokens[who] ?? who) // account name or raw ID token
  if (who !== undefined && !token) throw new Error(`no token for ${who}`)
  const auth = token ? `&auth=${token}` : ''
  const r = await fetch(`${DB}/${path}.json?ns=${NS}${auth}`, { method, body: body === undefined ? undefined : JSON.stringify(body) })
  return r.status
}
const OK = 200, DENIED = 401
const A = ACCOUNTS.ana.uid, C = ACCOUNTS.caio.uid, D = ACCOUNTS.dora.uid

before(async () => {
  await seed()
  for (const [k, a] of Object.entries(ACCOUNTS)) tokens[k] = (await signIn(a.email, a.password)).idToken
})

test('visitors (not signed in) can read and write nothing', async () => {
  assert.equal(await as(undefined, 'GET', ''), DENIED)
  assert.equal(await as(undefined, 'GET', 'talkscape_v1'), DENIED)
  assert.equal(await as(undefined, 'GET', 'talkscape_v1/students'), DENIED)
  assert.equal(await as(undefined, 'GET', `talkscape_v1/students/${A}`), DENIED)
  assert.equal(await as(undefined, 'GET', 'roles'), DENIED)
  assert.equal(await as(undefined, 'PUT', 'talkscape_v1', { wiped: true }), DENIED)
  assert.equal(await as(undefined, 'PUT', `talkscape_v1/students/x`, { id: 'x', active: false }), DENIED)
})

test('a learner reads only her own profile and data', async () => {
  assert.equal(await as('ana', 'GET', `talkscape_v1/students/${A}`), OK)
  assert.equal(await as('ana', 'GET', `talkscape_v1/users/${A}`), OK)
  assert.equal(await as('ana', 'GET', 'talkscape_v1/content'), OK)
  assert.equal(await as('ana', 'GET', `roles/${A}`), OK)
  // other learners, lists, teacher-only data
  assert.equal(await as('ana', 'GET', 'talkscape_v1'), DENIED)
  assert.equal(await as('ana', 'GET', 'talkscape_v1/students'), DENIED)
  assert.equal(await as('ana', 'GET', `talkscape_v1/students/${C}`), DENIED)
  assert.equal(await as('ana', 'GET', `talkscape_v1/users/${D}`), DENIED)
  assert.equal(await as('ana', 'GET', `talkscape_v1/private/${A}`), DENIED, 'teacher diary about Ana is private')
  assert.equal(await as('ana', 'GET', 'talkscape_v1/payments'), DENIED)
  assert.equal(await as('ana', 'GET', 'talkscape_v1/cadastros_pendentes'), DENIED)
  assert.equal(await as('ana', 'GET', `roles/${ACCOUNTS.teacher.uid}`), DENIED)
})

test('a learner writes only her own progress, never levels, journeys or access', async () => {
  assert.equal(await as('ana', 'PUT', `talkscape_v1/users/${A}/jsd_${A}`, { ge1: true, ge2: true }), OK)
  assert.equal(await as('ana', 'PUT', `talkscape_v1/users/${A}/avatar_${A}`, 'Lily'), OK)
  assert.equal(await as('ana', 'PUT', `talkscape_v1/users/${A}/actScore_${A}_ge2`, 90), OK)
  // teacher-authored keys
  assert.equal(await as('ana', 'PUT', `talkscape_v1/users/${A}/lv_${A}`, 'C2'), DENIED)
  assert.equal(await as('ana', 'PUT', `talkscape_v1/users/${A}/jrn_${A}`, 'business'), DENIED)
  assert.equal(await as('ana', 'PUT', `talkscape_v1/users/${A}/fb_${A}`, 'self-praise'), DENIED)
  assert.equal(await as('ana', 'PUT', `talkscape_v1/users/${A}`, {}), DENIED, 'cannot wipe her whole folder')
  // other people / shared areas
  assert.equal(await as('ana', 'PUT', `talkscape_v1/users/${D}/cjsd_${D}`, {}), DENIED)
  assert.equal(await as('ana', 'PUT', `talkscape_v1/students/${A}/active`, true), DENIED)
  assert.equal(await as('ana', 'PUT', `talkscape_v1/students/${A}`, { id: A, active: false, email: 'ana@example.com' }), DENIED, 'profile exists: no rewrite')
  assert.equal(await as('ana', 'PUT', 'talkscape_v1/content/acts_core_w1_ge1', []), DENIED)
  assert.equal(await as('ana', 'PUT', `roles/${A}`, 'admin'), DENIED, 'cannot promote herself')
})

test('an inactive learner (registered, not enrolled) gets no content and cannot write', async () => {
  assert.equal(await as('caio', 'GET', `talkscape_v1/students/${C}`), OK, 'can see her own pending profile')
  assert.equal(await as('caio', 'GET', 'talkscape_v1/content'), DENIED)
  assert.equal(await as('caio', 'PUT', `talkscape_v1/users/${C}/jsd_${C}`, { ge1: true }), DENIED)
})

test('course learners: active ones read content and write their own course progress', async () => {
  assert.equal(await as('dora', 'GET', `talkscape_v1/courseStudents/${D}`), OK)
  assert.equal(await as('dora', 'GET', 'talkscape_v1/content'), OK)
  assert.equal(await as('dora', 'PUT', `talkscape_v1/users/${D}/cjsd_${D}`, { ge1: true, ge2: true }), OK)
  assert.equal(await as('dora', 'GET', 'talkscape_v1/courseStudents'), DENIED)
})

test('self-registration creates only an inactive, basic profile', async () => {
  const s = await signUp('nova@example.com', 'senhaNova1')
  const uid = s.localId, tok = s.idToken
  const base = { id: uid, name: 'Nova', email: 'nova@example.com', avatar: 'Lily', createdAt: '2026-12-04' }
  assert.equal(await as(tok, 'PUT', `talkscape_v1/students/${uid}`, { ...base, active: true }), DENIED, 'cannot self-activate')
  assert.equal(await as(tok, 'PUT', `talkscape_v1/students/${uid}`, { ...base, active: false, jid: 'core' }), DENIED, 'cannot pick a journey')
  assert.equal(await as(tok, 'PUT', `talkscape_v1/students/${uid}`, { ...base, active: false, email: 'other@example.com' }), DENIED, 'must use own email')
  assert.equal(await as(tok, 'PUT', `talkscape_v1/students/someone-else`, { ...base, id: 'someone-else', active: false }), DENIED)
  assert.equal(await as(tok, 'PUT', `talkscape_v1/students/${uid}`, { ...base, active: false, phone: '11 9' }), OK)
  assert.equal(await as(tok, 'PATCH', `talkscape_v1/students/${uid}`, { active: true }), DENIED, 'no later self-edits')
  assert.equal(await as(tok, 'GET', 'talkscape_v1/content'), DENIED)
})

test('the teacher reads everything and manages learners, but cannot grant roles', async () => {
  assert.equal(await as('teacher', 'GET', 'talkscape_v1'), OK)
  assert.equal(await as('teacher', 'GET', `talkscape_v1/private/${A}`), OK)
  assert.equal(await as('teacher', 'PUT', `talkscape_v1/students/${C}/active`, true), OK)
  assert.equal(await as('teacher', 'PUT', `talkscape_v1/users/${A}/lv_${A}`, 'B2'), OK)
  assert.equal(await as('teacher', 'PUT', 'talkscape_v1/content/jBase_core_w2', [{ id: 't', en: 'x', pt: 'x', cat: 'vocab' }]), OK)
  assert.equal(await as('teacher', 'PUT', `roles/${A}`, 'teacher'), DENIED)
  assert.equal(await as('teacher', 'PUT', '', { wiped: true }), DENIED, 'cannot touch anything outside talkscape_v1')
  // activation took effect for Caio
  assert.equal(await as('caio', 'GET', 'talkscape_v1/content'), OK)
  assert.equal((await dbAdmin('GET', `talkscape_v1/users/${A}/lv_${A}`)), 'B2')
})

test('a learner cannot plant data under another learner\'s key, even inside her own folder', async () => {
  // Before the fix these returned 200: the teacher's merged view would have shown them as Dora's.
  assert.equal(await as('ana', 'PUT', `talkscape_v1/users/${A}/hw_${D}`, [{ t: 'forged' }]), DENIED)
  assert.equal(await as('ana', 'PUT', `talkscape_v1/users/${A}/jsd_${D}`, { x: true }), DENIED)
  assert.equal(await as('ana', 'PUT', `talkscape_v1/users/${A}/actScore_${D}_ge1`, 100), DENIED)
  assert.equal(await as('ana', 'PUT', `talkscape_v1/users/${A}/jsd_${A}_extra`, {}), DENIED, 'only the exact key')
  assert.equal(await as('ana', 'PUT', `talkscape_v1/users/${A}/actScore_${A}_ge1`, 100), OK, 'own score still works')
  assert.equal(await as('ana', 'PUT', `talkscape_v1/users/${A}/hab_${A}`, { d: 1 }), OK, 'own habits still work')
})

test('nobody can self-register with a username address (@alunos...)', async () => {
  const s = await signUp('novato@alunos.talkscape-by-renata.firebaseapp.com', 'qualquer1')
  const p = { id: s.localId, name: 'Novato', username: 'novato', email: s.email, active: false }
  assert.equal(await as(s.idToken, 'PUT', `talkscape_v1/students/${s.localId}`, p), DENIED)
  assert.equal(await as(s.idToken, 'PUT', `talkscape_v1/courseStudents/${s.localId}`, p), DENIED)
  assert.equal(await as(s.idToken, 'GET', 'talkscape_v1/content'), DENIED)
})

test('roles cannot be written by any client, by any route', async () => {
  for (const who of ['ana', 'dora', 'caio', 'teacher']) {
    const me = ACCOUNTS[who].uid
    assert.equal(await as(who, 'PUT', `roles/${me}`, 'admin'), DENIED, `${who}: PUT own role`)
    assert.equal(await as(who, 'DELETE', `roles/${ACCOUNTS.teacher.uid}`), DENIED, `${who}: delete teacher role`)
    assert.equal(await as(who, 'PATCH', '', { [`roles/${me}`]: 'admin' }), DENIED, `${who}: multi-path update at root`)
    assert.equal(await as(who, 'PUT', 'roles', { [me]: 'admin' }), DENIED, `${who}: replace roles node`)
    assert.equal(await as(who, 'GET', 'roles'), DENIED, `${who}: list roles`)
  }
  assert.deepEqual(await dbAdmin('GET', 'roles'), { [ACCOUNTS.teacher.uid]: 'teacher' }, 'roles unchanged')
})

test('self-registration: field types and sizes are enforced (a hostile sign-up cannot break the teacher panel)', async () => {
  const s = await signUp('tipos@example.com', 'senhaTipos1')
  const base = { id: s.localId, name: 'Tipos', email: 'tipos@example.com', active: false }
  const put = body => as(s.idToken, 'PUT', `talkscape_v1/students/${s.localId}`, body)
  assert.equal(await put({ ...base, name: { evil: 1 } }), DENIED, 'name as object')
  assert.equal(await put({ ...base, name: 'A'.repeat(201) }), DENIED, 'name too long')
  assert.equal(await put({ ...base, phone: 119 }), DENIED, 'phone as number')
  assert.equal(await put({ ...base, active: 'false' }), DENIED, 'active as text')
  assert.equal(await put({ ...base, avatar: ['Lily'] }), DENIED, 'avatar as list')
  const c = await signUp('tipos2@example.com', 'senhaTipos1')
  assert.equal(await as(c.idToken, 'PUT', `talkscape_v1/courseStudents/${c.localId}`, { id: c.localId, name: ['x'], email: 'tipos2@example.com', active: false }), DENIED)
  assert.equal(await put({ ...base, phone: '11 9', avatar: 'Lily', createdAt: '2026-12-04', username: 'tipos_ab12' }), OK, 'a normal sign-up still works')
})

test('inactive learners: own profile and own folder only; no content, no writes, nothing of others', async () => {
  await dbAdmin('PUT', `talkscape_v1/students/${C}/active`, false) // an earlier test activated Caio
  assert.equal(await as('caio', 'GET', `talkscape_v1/students/${C}`), OK)
  assert.equal(await as('caio', 'GET', `talkscape_v1/users/${C}`), OK, 'documented: her own data stays readable')
  assert.equal(await as('caio', 'GET', 'talkscape_v1/content'), DENIED)
  assert.equal(await as('caio', 'GET', `talkscape_v1/users/${A}`), DENIED)
  assert.equal(await as('caio', 'GET', `talkscape_v1/students/${A}`), DENIED)
  for (const k of [`jsd_${C}`, `hab_${C}`, `avatar_${C}`, `cq_${C}`, `hw_${C}`, `hwd_${C}`, `lv_${C}`]) assert.equal(await as('caio', 'PUT', `talkscape_v1/users/${C}/${k}`, 'x'), DENIED, k)
  assert.equal(await as('caio', 'PATCH', `talkscape_v1/students/${C}`, { active: true }), DENIED, 'cannot activate herself')
})

test('homework: the learner ticks what she did (hwd_) but can never change the teacher\'s statements (hw_)', async () => {
  await dbAdmin('PUT', `talkscape_v1/students/${A}/active`, true)
  const statements = await dbAdmin('GET', `talkscape_v1/users/${A}/hw_${A}`)
  assert.equal(await as('ana', 'PUT', `talkscape_v1/users/${A}/hw_${A}`, [{ id: 'h1', en: 'nothing to do', pt: 'nada', cat: 'writing' }]), DENIED, 'rewrite statements')
  assert.equal(await as('ana', 'PUT', `talkscape_v1/users/${A}/hw_${A}/0/en`, 'changed'), DENIED, 'edit one statement')
  assert.equal(await as('ana', 'DELETE', `talkscape_v1/users/${A}/hw_${A}`), DENIED, 'delete homework')
  assert.equal(await as('ana', 'PUT', `talkscape_v1/users/${A}/hw_${A}/0/done`, true), DENIED, 'old way of ticking')
  assert.deepEqual(await dbAdmin('GET', `talkscape_v1/users/${A}/hw_${A}`), statements, 'statements unchanged')
  assert.equal(await as('ana', 'PUT', `talkscape_v1/users/${A}/hwd_${A}`, { h1: true }), OK, 'tick as done')
  assert.equal(await as('ana', 'PUT', `talkscape_v1/users/${A}/hwd_${A}/h1`, false), OK, 'untick')
  assert.equal(await as('ana', 'PUT', `talkscape_v1/users/${A}/hwd_${A}`, { h1: 'feito' }), DENIED, 'only true/false')
  assert.equal(await as('ana', 'PUT', `talkscape_v1/users/${A}/hwd_${A}`, 'tudo feito'), DENIED, 'must be a map')
  assert.equal(await as('ana', 'PUT', `talkscape_v1/users/${D}/hwd_${D}`, { h1: true }), DENIED, 'someone else\'s')
  assert.equal(await as('teacher', 'PUT', `talkscape_v1/users/${A}/hw_${A}`, [...statements, { id: 'h2', en: 'Read', pt: 'Ler', cat: 'reading' }]), OK, 'teacher still assigns')
})
