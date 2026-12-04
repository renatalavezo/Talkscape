// Offline tests of the migration scripts (no Firebase, no network).
// Run: npm run test:migration
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { flatten } from '../../src/data/paths.js'
import { usernameToEmail, canonicalUsername, loginIdToEmail, usernameProblem, USERNAME_EMAIL_DOMAIN } from '../../src/auth/loginId.js'
import { webcrypto, randomBytes } from 'node:crypto'

const FIXTURE = 'tests/fixtures/legacy-export.json'
const tmp = () => mkdtempSync(join(tmpdir(), 'ts-mig-test-'))
const run = (script, ...args) => spawnSync('node', [`scripts/migration/${script}`, ...args], { encoding: 'utf8' })
const prepare = (input = FIXTURE, out = tmp()) => ({ out, r: run('prepare.mjs', input, out) })
const read = (dir, f) => JSON.parse(readFileSync(join(dir, f), 'utf8'))
// What Firebase does at sign-in with --hash-algo=SHA256 --rounds=1: SHA-256 of the typed password.
const firebaseAccepts = (user, typed) => createHash('sha256').update(typed.trim(), 'utf8').digest('base64') === user.passwordHash
const withExport = mutate => {
  const data = JSON.parse(readFileSync(FIXTURE, 'utf8')); mutate(data.talkscape_v1)
  const f = join(tmp(), 'export.json'); writeFileSync(f, JSON.stringify(data)); return f
}

test('old SHA-256 hex hashes are re-encoded byte-for-byte, and the old passwords still match', () => {
  const { out, r } = prepare(); assert.equal(r.status, 0, r.stderr)
  const users = Object.fromEntries(read(out, 'auth-import.json').users.map(u => [u.localId, u]))
  const src = JSON.parse(readFileSync(FIXTURE, 'utf8')).talkscape_v1
  const ana = users.st_1700000000000_ab12
  assert.equal(Buffer.from(ana.passwordHash, 'base64').toString('hex'), src.students[0].password, 'same bytes')
  assert.ok(firebaseAccepts(ana, 'senhaAna1'))
  assert.ok(firebaseAccepts(ana, '  senhaAna1 '), 'old app trimmed; new app trims too')
  assert.ok(!firebaseAccepts(ana, 'senhaana1'))
})

test('legacy plain-text passwords are hashed exactly as the old login compared them', () => {
  const { out } = prepare()
  const bia = read(out, 'auth-import.json').users.find(u => u.localId === '1700000000001')
  assert.ok(firebaseAccepts(bia, 'legacyBia'))
  assert.equal(bia.email, 'bia@alunos.talkscape-by-renata.firebaseapp.com', 'username-only → synthetic login address')
})

test('a changed password (pwd_<id>) wins over the original one, like in the old app', () => {
  const { out } = prepare()
  const dora = read(out, 'auth-import.json').users.find(u => u.localId === 'cs_1700000000003')
  assert.ok(firebaseAccepts(dora, 'senhaNovaDora1'))
})

test('canaries go through the same conversion and cover every case the old app allowed', () => {
  const { out } = prepare()
  const auth = read(out, 'canary.json').users, logins = read(out, 'canary-logins.json')
  assert.equal(auth.length, 4)
  assert.ok(logins.some(l => l.password.trim().length < 6), 'short password case')
  assert.ok(logins.some(l => /[^\x00-\x7f]/.test(l.password)), 'non-ASCII case')
  logins.forEach((l, i) => assert.ok(firebaseAccepts(auth[i], l.password), l.what))
  assert.ok(auth.every(u => u.localId.startsWith('migration-canary-')))
})

test('no password, hash or shared password reaches the new database tree', () => {
  const { out } = prepare()
  const text = readFileSync(join(out, 'talkscape_v1.json'), 'utf8')
  for (const bad of ['"password"', 'teacherPass', 'old-shared-teacher-password', '"pwd_', 'legacyBia', '41cda16598c1']) assert.ok(!text.includes(bad), bad)
})

test('duplicate logins block the migration and nothing importable is written', () => {
  const f = withExport(n => { n.courseStudents[0].email = 'ana@example.com' })
  const { out, r } = prepare(f)
  assert.equal(r.status, 1)
  assert.ok(!existsSync(join(out, 'auth-import.json')) && !existsSync(join(out, 'talkscape_v1.json')))
  assert.match(readFileSync(join(out, 'report.md'), 'utf8'), /repetido `ana@example.com`/)
})

test('logins that could not work block the migration: "@" in a username, invalid email, duplicate id', () => {
  const cases = [
    [n => { n.students[1].username = 'bia@casa' }, /contém "@"/],
    [n => { n.students[0].email = 'ana arroba gmail' }, /não é válido/],
    [n => { n.courseStudents[0].id = n.students[0].id; n.courseStudents[0].email = 'outra@example.com' }, /Id duplicado/],
  ]
  for (const [mutate, why] of cases) {
    const { out, r } = prepare(withExport(mutate))
    assert.equal(r.status, 1, String(why))
    assert.match(readFileSync(join(out, 'report.md'), 'utf8'), why)
    assert.ok(!existsSync(join(out, 'auth-import.json')), 'nothing importable may be written')
  }
})

test('two usernames that look different but normalize to the same login are caught as duplicates', () => {
  const f = withExport(n => { n.students.push({ id: 'st_dup', name: 'Bia 2', username: ' BIA ', password: 'outra1' }) })
  const { r } = prepare(f)
  assert.equal(r.status, 1)
})

test('an already-migrated export is refused; output never goes where Git or Hosting would pick it up', () => {
  const migrated = join(tmp(), 'm.json'); writeFileSync(migrated, JSON.stringify({ talkscape_v1: { users: {} } }))
  assert.equal(run('prepare.mjs', migrated, tmp()).status, 1)
  for (const bad of ['public/mig-test', 'dist/mig-test', 'scripts/mig-test']) {
    const r = run('prepare.mjs', FIXTURE, bad)
    assert.equal(r.status, 1, bad); assert.match(r.stderr, /Recusado/)
    assert.ok(!existsSync(bad), `${bad} must not be created`); rmSync(bad, { recursive: true, force: true })
  }
})

test('prepare is deterministic: same export, same import files', () => {
  const a = prepare().out, b = prepare().out
  for (const f of ['auth-import.json', 'talkscape_v1.json']) assert.equal(readFileSync(join(a, f), 'utf8'), readFileSync(join(b, f), 'utf8'), f)
})

// ---- auth-plan: safe re-runs ----
const plan = (existing) => {
  const { out } = prepare()
  const ex = join(out, 'existing.json'); writeFileSync(ex, JSON.stringify({ users: existing }))
  const r = run('auth-plan.mjs', ex, join(out, 'auth-import.json'))
  const todo = existsSync(join(out, 'to-import.json')) ? read(out, 'to-import.json').users : null
  return { r, todo, all: read(out, 'auth-import.json').users }
}
const teacher = { localId: 'renata-uid', email: 'renata@example.com' }

test('auth-plan: fresh project → import everything', () => {
  const { r, todo, all } = plan([teacher])
  assert.equal(r.status, 0); assert.equal(todo.length, all.length)
})

test('auth-plan: interrupted import → only the missing accounts, never re-importing existing ones', () => {
  const { all } = plan([])
  const half = all.slice(0, 2).map(u => ({ localId: u.localId, email: u.email }))
  const { r, todo } = plan([teacher, ...half])
  assert.equal(r.status, 0)
  assert.deepEqual(todo.map(u => u.localId).sort(), all.slice(2).map(u => u.localId).sort())
  const done = plan([teacher, ...all.map(u => ({ localId: u.localId, email: u.email }))])
  assert.equal(done.todo.length, 0); assert.match(done.r.stdout, /Importação completa/)
})

test('auth-plan: an email already owned by another account blocks everything (squatting, teacher email)', () => {
  const squat = plan([teacher, { localId: 'stranger', email: 'bia@alunos.talkscape-by-renata.firebaseapp.com' }])
  assert.equal(squat.r.status, 1); assert.equal(squat.todo, null); assert.match(squat.r.stdout, /já pertence a outra conta/)
  const t = plan([{ localId: 'renata-uid', email: 'dora@example.com' }])
  assert.equal(t.r.status, 1)
  const uid = plan([{ localId: 'st_1700000000000_ab12', email: 'other@example.com' }])
  assert.equal(uid.r.status, 1); assert.match(uid.r.stdout, /OUTRO email/)
})

test('auth-plan: leftover canaries are flagged', () => {
  const { r } = plan([teacher, { localId: 'migration-canary-1', email: 'migration-canary-1@alunos.talkscape-by-renata.firebaseapp.com' }])
  assert.equal(r.status, 0); assert.match(r.stdout, /canário/)
})

// ---- check-db: post-import verification ----
const checkDb = (mutate, extra = []) => {
  const { out } = prepare()
  const tree = read(out, 'talkscape_v1.json')
  const dump = { talkscape_v1: JSON.parse(JSON.stringify(tree)), roles: { 'renata-uid': 'teacher' } }
  mutate?.(dump)
  writeFileSync(join(out, 'after.json'), JSON.stringify(dump))
  return run('check-db.mjs', join(out, 'after.json'), join(out, 'talkscape_v1.json'), '--teacher-uid', 'renata-uid', ...extra)
}
test('check-db: a faithful import passes (RTDB dropping empty values is fine)', () => {
  const r = checkDb(d => {
    d.talkscape_v1.emptyNode = {} // RTDB never stores empty nodes
    const hw = Object.entries(d.talkscape_v1.users).find(([, k]) => Object.keys(k).some(x => x.startsWith('hw_')))
    if (hw) { const key = Object.keys(hw[1]).find(x => x.startsWith('hw_')); hw[1][key] = { ...hw[1][key] } } // array exported as {0:…}
  })
  assert.equal(r.status, 0, r.stdout)
})
test('check-db: a second role, a leftover password or a partial import fails', () => {
  assert.equal(checkDb(d => { d.roles.someone = 'teacher' }).status, 1)
  assert.equal(checkDb(d => { d.roles = { 'renata-uid': 'admin' } }).status, 1)
  assert.equal(checkDb(d => { d.talkscape_v1.students['1700000000001'].password = 'x' }).status, 1)
  assert.equal(checkDb(d => { delete d.talkscape_v1.users }).status, 1)
  assert.equal(checkDb(d => { d.old_backup = {} ; d.old_backup.k = 1 }).status, 1)
})

// ---- the merged teacher view ignores keys planted in the wrong folder ----
test('flatten: a key named after another learner is ignored when it sits in someone else\'s folder', () => {
  const f = flatten({ students: { a1: { id: 'a1' } }, courseStudents: { d22: { id: 'd22' } },
    users: { a1: { jsd_a1: 1, hw_d22: ['forged'] }, d22: { hw_d22: ['real'] } } })
  assert.deepEqual(f.hw_d22, ['real']); assert.equal(f.jsd_a1, 1)
  const g = flatten({ users: { a1: { hw_d22: ['forged'] } }, courseStudents: { d22: { id: 'd22' } } })
  assert.equal(g.hw_d22, undefined)
})

// ---- usernames → synthetic login address ----
// Reverse of usernameToEmail, to prove no two usernames share an address.
const decode = email => email.split('@')[0].replace(/~([0-9a-f]{6})/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))

test('usernames: same rules as the old login (trim, case) plus Unicode NFC', () => {
  assert.equal(usernameToEmail(' BIA '), usernameToEmail('bia'))
  assert.equal(usernameToEmail('JOÃO'), usernameToEmail('joão'))
  assert.equal(usernameToEmail('joão'.normalize('NFD')), usernameToEmail('joão'.normalize('NFC')), 'composed and decomposed accents are one username')
  assert.equal(loginIdToEmail('  Bia '), usernameToEmail('bia'))
  assert.equal(loginIdToEmail(' Ana@Example.com '), 'ana@example.com', 'anything with @ is an email')
})

test('usernames: after normalization the encoding is reversible, so two different CANONICAL usernames never share an address', () => {
  // the collisions found in the audit (variable-length escapes)
  assert.notEqual(usernameToEmail('é1'), usernameToEmail('ຑ'))
  assert.notEqual(usernameToEmail('ãa'), usernameToEmail('ฺ'))
  assert.notEqual(usernameToEmail('a~e9'), usernameToEmail('a绩'))
  // fuzz: random usernames from a hostile alphabet
  const alphabet = ['a', 'z', '0', '9', '.', '_', '-', '~', ' ', '@', 'é', 'ã', 'ç', 'Ç', 'ß', 'İ', '́', 'ຑ', '😀', ' ', 'e', '1']
  const seen = new Map()
  for (let i = 0; i < 20000; i++) {
    const len = 1 + (randomBytes(1)[0] % 8)
    const name = Array.from(randomBytes(len), b => alphabet[b % alphabet.length]).join('')
    const canon = canonicalUsername(name)
    if (!canon || canon.includes('@')) continue
    const email = usernameToEmail(name)
    assert.equal(decode(email), canon, `not reversible: ${JSON.stringify(name)}`)
    if (seen.has(email)) assert.equal(seen.get(email), canon, `collision: ${JSON.stringify(name)}`)
    seen.set(email, canon)
  }
})

test('usernames: every address is a valid email local part', () => {
  for (const name of ['.bia', 'bia.', 'a..b', '...', 'maria.souza', 'ana maria', 'joão', '~', '😀']) {
    const [local, domain] = usernameToEmail(name).split('@')
    assert.equal(domain, USERNAME_EMAIL_DOMAIN)
    assert.match(local, /^[a-z0-9_~-]+(\.[a-z0-9_~-]+)*$/, `${name} → ${local}`)
  }
  assert.equal(usernameProblem('a@b'), 'at-sign')
  assert.equal(usernameProblem('   '), 'empty')
  assert.equal(usernameProblem('ç'.repeat(10)), 'too-long')
  assert.equal(usernameProblem('maria.souza'), null)
})

// ---- password hashes ----
test('hex → base64 keeps the exact 32 bytes (10,000 random hashes)', () => {
  for (let i = 0; i < 10000; i++) {
    const bytes = randomBytes(32), hex = bytes.toString('hex')
    const b64 = Buffer.from(hex, 'hex').toString('base64') // the conversion prepare.mjs uses
    const back = Buffer.from(b64, 'base64')
    assert.equal(back.length, 32); assert.ok(back.equals(bytes))
    assert.ok(Buffer.from(b64.replace(/\//g, '_').replace(/\+/g, '-'), 'base64url').equals(bytes), 'web-safe form sent by the CLI')
  }
})

test('every kind of password: old app hash (WebCrypto, as in the browser) = what Firebase will check', async () => {
  const oldHashPassword = async plain => Buffer.from(await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(plain))).toString('hex') // utils.js @258ac60
  const passwords = ['senha123', 'ab12c', '  com espaços  ', 'Ção ñé 2026', 'joão'.normalize('NFD'), 'emoji 😀🎉', 'tab\tdentro', 'aspas "\' \\ /', ' nbsp ', 'x'.repeat(200)]
  for (const p of passwords) {
    const data = JSON.parse(readFileSync(FIXTURE, 'utf8'))
    data.talkscape_v1.students[0].password = await oldHashPassword(p.trim())   // stored by the old app (it hashed the trimmed password)
    data.talkscape_v1.students[1].password = p                                   // legacy plain text
    const f = join(tmp(), 'e.json'); writeFileSync(f, JSON.stringify(data))
    const { out, r } = prepare(f); assert.equal(r.status, 0, r.stdout)
    const users = read(out, 'auth-import.json').users
    for (const id of ['st_1700000000000_ab12', '1700000000001']) {
      const u = users.find(x => x.localId === id)
      assert.ok(firebaseAccepts(u, p), `${JSON.stringify(p)} (${id})`)
      assert.ok(!firebaseAccepts(u, p + 'x'))
    }
  }
})

test('auth-plan: a plan with the same uid or email twice is refused; never writes into published folders', () => {
  const { out } = prepare()
  const ex = join(out, 'existing.json'); writeFileSync(ex, JSON.stringify({ users: [] }))
  const users = read(out, 'auth-import.json').users
  const dup = join(out, 'dup.json'); writeFileSync(dup, JSON.stringify({ users: [...users, { ...users[0], email: 'zz@example.com' }] }))
  const r = run('auth-plan.mjs', ex, dup)
  assert.equal(r.status, 1); assert.match(r.stdout, /uid .* 2 vezes/)
  const bad = run('auth-plan.mjs', ex, join(out, 'auth-import.json'), 'public/to-import.json')
  assert.equal(bad.status, 1); assert.ok(!existsSync('public/to-import.json'))
})

test('rehearsal learners: stored like the old app, and their logins match what Firebase will check', () => {
  const dir = tmp(), copy = join(dir, 'sub', 'copia.json')
  const r = run('add-rehearsal-learners.mjs', FIXTURE, copy); assert.equal(r.status, 0, r.stderr)
  const logins = read(join(dir, 'sub'), 'copia.logins.json')
  const { out, r: p } = prepare(copy); assert.equal(p.status, 0, p.stdout)
  const users = read(out, 'auth-import.json').users
  for (const l of logins) {
    const u = users.find(x => x.email === l.email)
    assert.ok(u, `${l.typed} not migrated`)
    assert.ok(firebaseAccepts(u, l.password), l.what)
    assert.equal(loginIdToEmail(l.typed), l.email, `typing "${l.typed}" reaches the account`)
  }
  assert.ok(logins.some(l => l.password.length < 6) && logins.some(l => /[^\x00-\x7f]/.test(l.typed)))
  assert.equal(run('add-rehearsal-learners.mjs', FIXTURE, 'public/x.json').status, 1)
  assert.ok(!existsSync('public/x.json'))
})

test('homework: old "done" ticks move to hwd_, statements keep everything else', () => {
  const f = withExport(n => {
    const id = n.students[0].id
    n[`hw_${id}`] = [{ id: 'h1', en: 'A', pt: 'A', cat: 'writing', done: true }, { id: 'h2', en: 'B', pt: 'B', cat: 'reading', done: false, due: '2026-12-10' }]
  })
  const { out, r } = prepare(f); assert.equal(r.status, 0, r.stdout)
  const tree = read(out, 'talkscape_v1.json'), A = 'st_1700000000000_ab12'
  assert.deepEqual(tree.users[A][`hw_${A}`], [{ id: 'h1', en: 'A', pt: 'A', cat: 'writing' }, { id: 'h2', en: 'B', pt: 'B', cat: 'reading', due: '2026-12-10' }])
  assert.deepEqual(tree.users[A][`hwd_${A}`], { h1: true })
  const g = withExport(n => { n[`hw_${n.students[0].id}`] = [{ en: 'sem id', done: true }] })
  assert.match(readFileSync(join(prepare(g).out, 'report.md'), 'utf8'), /sem id válido/)
})

test('tools.mjs: count / same (key order ignored) / partial, and partial refuses published folders', () => {
  const d = tmp()
  const a = join(d, 'a.json'), b = join(d, 'b.json')
  writeFileSync(a, JSON.stringify({ talkscape_v1: { students: [{ id: 's1' }, null, { id: 's2' }], courseStudents: { c1: { id: 'c1' } } } }))
  writeFileSync(b, JSON.stringify({ talkscape_v1: { courseStudents: { c1: { id: 'c1' } }, students: [{ id: 's1' }, null, { id: 's2' }] } }))
  assert.match(run('tools.mjs', 'count', a).stdout, /^2 alunas particulares, 1 alunas de curso \(formato antigo\)/)
  let r = run('tools.mjs', 'same', a, b); assert.equal(r.status, 0); assert.match(r.stdout, /IGUAIS/)
  writeFileSync(b, JSON.stringify({ talkscape_v1: { students: [{ id: 's1' }] } }))
  r = run('tools.mjs', 'same', a, b); assert.equal(r.status, 1); assert.match(r.stdout, /DIFERENTES/)
  const plan = join(d, 'auth-import.json'), part = join(d, 'parcial.json')
  writeFileSync(plan, JSON.stringify({ users: [{ localId: 'u1' }, { localId: 'u2' }, { localId: 'u3' }] }))
  r = run('tools.mjs', 'partial', plan, part, '2'); assert.equal(r.status, 0)
  assert.deepEqual(JSON.parse(readFileSync(part, 'utf8')).users.map(u => u.localId), ['u1', 'u2'])
  r = run('tools.mjs', 'partial', plan, 'public/parcial.json', '2'); assert.equal(r.status, 1)
  assert.ok(!existsSync('public/parcial.json'))
  assert.equal(run('tools.mjs').status, 2)
  rmSync(d, { recursive: true, force: true })
})

test('teacher-role.json holds exactly the string "teacher"', () => {
  assert.equal(JSON.parse(readFileSync('scripts/migration/teacher-role.json', 'utf8')), 'teacher')
})
