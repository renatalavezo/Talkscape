// Offline tests of the migration scripts (no Firebase, no network).
// Run: npm run test:migration
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync, readdirSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { flatten } from '../../src/data/paths.js'
import { usernameToEmail, canonicalUsername, loginIdToEmail, usernameProblem, USERNAME_EMAIL_DOMAIN } from '../../src/auth/loginId.js'
import { webcrypto, randomBytes } from 'node:crypto'

const FIXTURE = 'tests/fixtures/legacy-export.json'
const tmp = () => mkdtempSync(join(tmpdir(), 'ts-mig-test-'))
const run = (script, ...args) => spawnSync('node', [`scripts/migration/${script}`, ...args], { encoding: 'utf8' })
const prepare = (input = FIXTURE, out = tmp()) => ({ out, r: run('prepare.mjs', input, out) })
const read = (dir, f) => JSON.parse(readFileSync(join(dir, f), 'utf8'))

// Folders whose content is published or shipped: public/ (Vite copies it into dist/),
// dist/ (what `firebase deploy` publishes) and src/ (bundled). A file a test leaves there
// may not even show in `git status` (perfil*.json is in .gitignore), so tests that try
// to write there use names that cannot already exist, remove what they could have
// created in a finally block, and compare a listing of these folders before and after.
const PUBLISHED = ['public', 'dist', 'src']
const listFiles = dir => !existsSync(dir) ? [] : readdirSync(dir, { withFileTypes: true })
  .flatMap(e => e.isDirectory() ? listFiles(join(dir, e.name)) : [join(dir, e.name)]).sort()
const publishedSnapshot = () => PUBLISHED.flatMap(listFiles)
const PUBLISHED_AT_START = publishedSnapshot()
const uniqueName = what => `ts-mig-test-${what}-${process.pid}-${Date.now()}`
const PUBLISHED_REFUSAL = /fica dentro de dist\/, public\/ ou src\//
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

// ---------------------------------------------------------------------------
// Local check of the real backup (--check-only), the profile, the synthetic
// rehearsal data, and the guarantee that no script runs a Firebase operation.
// ---------------------------------------------------------------------------
import { classifyStoredPassword } from '../../scripts/migration/password-format.mjs'
import { validateProfile, FAMILIES, SECTIONS, FAMILY_FIELDS } from '../../scripts/migration/profile-schema.mjs'
import { JOURNEYS } from '../../src/constants/journeys.js'
import { ownerOf } from '../../src/data/paths.js'

const ROOT = resolve('.')
const runIn = (cwd, script, ...args) => spawnSync('node', [join(ROOT, 'scripts/migration', script), ...args], { encoding: 'utf8', cwd })
// Every value of the fixture that identifies someone or is secret (names, emails,
// usernames, phones, passwords/hashes, ids, private texts).
const sensitive = (() => {
  const n = JSON.parse(readFileSync(FIXTURE, 'utf8')).talkscape_v1
  const out = new Set([n.teacherPass, 'legacyBia', 'private teacher note', 'Great progress!', 'How do I say saudade?', 'Eva', 'eva@example.com'])
  for (const r of [...n.students, ...n.courseStudents]) for (const f of ['id', 'name', 'email', 'username', 'phone', 'password']) if (r[f]) out.add(String(r[f]))
  for (const [k, v] of Object.entries(n)) if (k.startsWith('pwd_')) out.add(v)
  return [...out]
})()
const leaks = text => sensitive.filter(v => text.includes(v))
const sha = f => createHash('sha256').update(readFileSync(f)).digest('hex')

test('--check-only: reads the backup without changing it, writes no file, and shows no personal data', () => {
  const dir = tmp(), backup = join(dir, 'backup.json')
  writeFileSync(backup, readFileSync(FIXTURE))
  const before = { hash: sha(backup), mtime: statSync(backup).mtimeMs }
  const cwd = tmp()
  const r = runIn(cwd, 'prepare.mjs', backup, '--check-only')
  assert.equal(r.status, 0, r.stderr)
  assert.equal(sha(backup), before.hash, 'backup content unchanged'); assert.equal(statSync(backup).mtimeMs, before.mtime, 'backup not rewritten')
  assert.deepEqual(readdirSync(cwd), [], 'nothing written in the working folder (no migration-output/)')
  assert.deepEqual(readdirSync(dir), ['backup.json'], 'nothing written next to the backup')
  assert.deepEqual(leaks(r.stdout + r.stderr), [], 'no name, email, username, phone, id or password on screen')
  assert.match(r.stdout, /3 particulares, 1 de curso/)
  // with a pasta de saída: refused (check-only never writes migration files)
  assert.equal(runIn(cwd, 'prepare.mjs', backup, join(cwd, 'out'), '--check-only').status, 2)
  assert.deepEqual(readdirSync(cwd), [])
})

test('--check-only on a backup with problems: blocks and lists problem TYPES, never who', () => {
  const f = withExport(n => {
    n.students[1].username = 'bia@x'                     // username with @
    n.students.push({ ...n.students[0], id: 'st_dup_1' }) // same email twice
    n.courseStudents[0].password = 12345                  // not text: unknown format
    delete n[`pwd_${n.courseStudents[0].id}`]
  })
  const cwd = tmp()
  const r = runIn(cwd, 'prepare.mjs', f, '--check-only')
  assert.equal(r.status, 1)
  assert.match(r.stdout, /BLOQUEADO/)
  assert.match(r.stdout, /1 × usuário com "@"/); assert.match(r.stdout, /mesmo email ou usuário em duas alunas/)
  assert.match(r.stdout, /formato desconhecido: 1 × não é texto \(number\)/)
  assert.deepEqual(leaks(r.stdout + r.stderr).filter(v => v !== '12345'), [])
  assert.ok(!r.stdout.includes('st_dup_1') && !r.stdout.includes('bia@x'))
  assert.deepEqual(readdirSync(cwd), [])
})

test('perfil.json: integer counts under fixed names plus the fixed format id; nothing that identifies a learner', () => {
  const dir = tmp(), perfil = join(dir, 'perfil.json')
  const r = runIn(dir, 'prepare.mjs', resolve(FIXTURE), '--check-only', '--perfil', perfil)
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(readdirSync(dir), ['perfil.json'], 'the profile is the only file written')
  const raw = readFileSync(perfil, 'utf8'), p = JSON.parse(raw)
  validateProfile(p)
  assert.deepEqual(leaks(raw), [])
  const walk = (v, path) => {
    if (path === 'formato') return assert.equal(v, 'talkscape-perfil-v1')
    if (v && typeof v === 'object') return Object.entries(v).forEach(([k, x]) => walk(x, path ? `${path}.${k}` : k))
    assert.ok(Number.isInteger(v) && v >= 0, `${path} must be a count`)
  }
  walk(p, '')
  const allowedNames = new Set(['formato', 'chaves', 'outrasChaves', ...Object.keys(SECTIONS), ...Object.values(SECTIONS).flat(), ...FAMILIES, ...FAMILY_FIELDS])
  for (const name of raw.match(/"[^"]*"\s*:/g).map(m => m.slice(1, m.lastIndexOf('"')))) assert.ok(allowedNames.has(name), `unexpected name ${name}`)
  // the profile refuses to overwrite the backup and to go into published folders
  assert.equal(runIn(dir, 'prepare.mjs', resolve(FIXTURE), '--check-only', '--perfil', resolve(FIXTURE)).status, 1)
  // ...refused for the reason "published folder", and NOTHING is left there, even if the
  // refusal ever breaks: the finally block removes only what this test could have created.
  assert.ok(!existsSync('public/perfil.json'), 'public/perfil.json already exists (left by an earlier run?): delete it and run again')
  const before = publishedSnapshot()
  const attempts = ['public/perfil.json', ...PUBLISHED.map(d => join(d, `${uniqueName('perfil')}.json`)),
    resolve('public', `${uniqueName('perfil-abs')}.json`), join('scripts', '..', 'public', `${uniqueName('perfil-rel')}.json`)]
  try {
    for (const target of attempts) {
      const r = run('prepare.mjs', FIXTURE, '--check-only', '--perfil', target)
      assert.equal(r.status, 1, target); assert.match(r.stderr, PUBLISHED_REFUSAL, target)
      assert.ok(!existsSync(target), `${target} must not be created`)
    }
  } finally { for (const target of attempts) rmSync(target, { force: true }) }
  assert.deepEqual(publishedSnapshot(), before, 'nothing left in public/, dist/ or src/')
})

test('password formats: every format the old app stored is accepted; ANY other is detected and blocks', () => {
  const hex = createHash('sha256').update('x').digest('hex')
  for (const v of [hex, 'abc12', '  com espaços  ', 'Ção ñé', 'tab\tdentro', '😀 emoji', 'z'.repeat(256), '"aspas"', 'Senha123'])
    assert.notEqual(classifyStoredPassword(v).kind, 'unknown', JSON.stringify(v))
  for (const v of [undefined, null, '']) assert.equal(classifyStoredPassword(v).kind, 'missing')
  const notContemplated = [
    12345, 0, true, false, {}, { hash: hex }, [hex], ['a'], '   ', '\t',
    hex.toUpperCase(), hex.slice(0, 32), hex.slice(0, 40), hex + hex, 'A'.repeat(64),
    Buffer.from(hex, 'hex').toString('base64'), Buffer.from(hex, 'hex').toString('base64url'),
    '$2b$10$abcdefghijklmnopqrstuv', '$argon2id$v=19$m=65536', '$6$salt$hash', 'sha256:' + hex, 'pbkdf2$100000$x',
    'linha\nquebrada', 'nul\u0000', 'x'.repeat(257),
  ]
  for (const v of notContemplated) assert.equal(classifyStoredPassword(v).kind, 'unknown', JSON.stringify(v))
  assert.equal(classifyStoredPassword('textoPuro', { source: 'pwd' }).kind, 'unknown', 'pwd_ was only ever written as hex')
  // Fuzz: whatever the value, the classifier answers, and 'hex'/'plain' only for what the old app could compare.
  for (let i = 0; i < 20000; i++) {
    const len = randomBytes(1)[0] % 300
    const v = [() => randomBytes(len).toString('latin1'), () => randomBytes(len).toString('hex'), () => randomBytes(len % 64).toString('base64'), () => Number(randomBytes(4).readUInt32LE()), () => '$' + randomBytes(len % 30).toString('hex')][i % 5]()
    const k = classifyStoredPassword(v).kind
    assert.ok(['hex', 'plain', 'missing', 'unknown'].includes(k))
    if (k === 'hex') assert.match(v, /^[0-9a-f]{64}$/)
    if (k === 'plain') assert.ok(typeof v === 'string' && v.trim() && v.length <= 256 && !/[\u0000-\u0008\u000a-\u001f\u007f]/.test(v) && !/^[0-9a-fA-F]{32,}$/.test(v.trim()), JSON.stringify(v))
  }
  // prepare blocks on each of them (no import file written), both in the record and in pwd_
  for (const v of [12345, hex.toUpperCase(), '$2b$10$abcdefghijklmnopqrstuv', '   ']) {
    const { out, r } = prepare(withExport(n => { n.students[0].password = v }))
    assert.equal(r.status, 1, JSON.stringify(v)); assert.ok(!existsSync(join(out, 'auth-import.json')))
    assert.match(readFileSync(join(out, 'report.md'), 'utf8'), /formato que o app antigo não gravava/)
  }
  const { r } = prepare(withExport(n => { n[`pwd_${n.courseStudents[0].id}`] = 'texto puro em pwd' }))
  assert.equal(r.status, 1)
})

const syn = (perfil, dir = tmp()) => { const out = join(dir, 'ficticio.json'); return { dir, out, r: run('synthetic-export.mjs', out, ...(perfil ? ['--perfil', perfil] : [])) } }

test('synthetic export: refuses anything but a valid profile (a backup is never read)', () => {
  const dir = tmp()
  for (const bad of [FIXTURE, withExport(() => {})]) {
    const { out, r } = syn(bad, dir)
    assert.equal(r.status, 1, bad); assert.match(r.stderr, /não é um perfil válido|grande demais/); assert.ok(!existsSync(out))
  }
  const good = JSON.parse(readFileSync(join((() => { const d = tmp(); runIn(d, 'prepare.mjs', resolve(FIXTURE), '--check-only', '--perfil', join(d, 'p.json')); return d })(), 'p.json'), 'utf8'))
  const variants = [
    { ...good, nome: 'Ana Teste' },                                   // extra field
    { ...good, alunas: { ...good.alunas, particulares: 'três' } },    // text instead of a number
    { ...good, alunas: { ...good.alunas, particulares: -1 } },        // negative
    { ...good, chaves: { ...good.chaves, st_1700000000000_ab12: good.chaves.lv } }, // a key named after an id
    { ...good, formato: 'outro' },
  ]
  for (const v of variants) {
    const f = join(dir, 'perfil-ruim.json'); writeFileSync(f, JSON.stringify(v))
    const { out, r } = syn(f, dir); assert.equal(r.status, 1, JSON.stringify(v).slice(0, 80)); assert.ok(!existsSync(out))
  }
  const big = join(dir, 'grande.json'); writeFileSync(big, JSON.stringify({ ...good, x: 'y'.repeat(70000) }))
  assert.match(syn(big, dir).r.stderr, /grande demais/)
  // Static: the generator reads exactly one file (the profile) and runs nothing.
  const src = readFileSync('scripts/migration/synthetic-export.mjs', 'utf8')
  assert.deepEqual(src.match(/readFileSync\([^)]*\)/g), ['readFileSync(perfilPath, \'utf8\')'])
  assert.ok(!/child_process|fetch\(|readdirSync|createReadStream/.test(src))
})

test('synthetic export: fictitious data only, every old password format, valid relations, migrates cleanly', () => {
  const pdir = tmp(), perfil = join(pdir, 'p.json')
  runIn(pdir, 'prepare.mjs', resolve(FIXTURE), '--check-only', '--perfil', perfil)
  for (const p of [perfil, null]) {
    const { dir, out, r } = syn(p)
    assert.equal(r.status, 0, r.stderr)
    const raw = readFileSync(out, 'utf8'), node = JSON.parse(raw).talkscape_v1
    assert.deepEqual(leaks(raw), [], 'nothing from the real data')
    const emails = [...raw.matchAll(/"(?:email)": "([^"]+)"/g)].map(m => m[1])
    assert.ok(emails.length && emails.every(e => e.endsWith('@example.com')), 'emails deliver to nobody')
    // every format of the old app is present
    const recs = [...node.students, ...node.courseStudents]
    const kinds = new Set(recs.map(x => classifyStoredPassword(node[`pwd_${x.id}`] || x.password, { source: node[`pwd_${x.id}`] ? 'pwd' : 'password' }).kind))
    assert.ok(kinds.has('hex') && kinds.has('plain') && !kinds.has('unknown'))
    assert.ok(recs.some(x => node[`pwd_${x.id}`]), 'a changed password')
    assert.ok(recs.some(x => x.username && x.username !== x.username.normalize('NFC')), 'a decomposed-Unicode username')
    // relations
    const ids = recs.map(x => x.id)
    assert.equal(new Set(ids).size, ids.length, 'unique ids')
    for (const k of Object.keys(node)) if (/^(lv|jrn|jsd|hw|fb|cq|cjsd|diary|jt|actScore|hab|chab|mat|cal|resv|avatar|seenTour|ig|in|welcome|cjrn)_/.test(k) && k !== 'cal_global') assert.ok(ownerOf(k, ids), `${k} has an owner`)
    const journeyIds = JOURNEYS.map(j => j.id), taskIds = new Set(JOURNEYS.flatMap(j => j.weeks.flatMap(w => w.tasks.map(t => t.id))))
    for (const [k, v] of Object.entries(node)) {
      if (/^(jrn|cjrn)_/.test(k)) assert.ok(journeyIds.includes(v), k)
      if (/^c?jsd_/.test(k)) for (const t of Object.keys(v)) assert.ok(taskIds.has(t), `${k}: ${t}`)
      if (k.startsWith('hw_')) assert.equal(new Set(v.map(h => h.id)).size, v.length, `${k}: unique homework ids`)
      if (k.startsWith('acts_')) assert.ok(taskIds.has(k.split('_').slice(3).join('_')), k)
    }
    for (const pay of node.payments) assert.ok(ids.includes(pay.sid), 'payment → existing learner')
    for (const x of node.courseStudents) assert.ok(journeyIds.includes(x.jid))
    // migrates without blocking; ticks point at existing statements
    const { out: mout, r: pr } = prepare(out); assert.equal(pr.status, 0, pr.stdout)
    const tree = read(mout, 'talkscape_v1.json')
    for (const [id, keys] of Object.entries(tree.users)) {
      const hw = keys[`hw_${id}`], hwd = keys[`hwd_${id}`]
      if (hwd) for (const h of Object.keys(hwd)) assert.ok(hw.some(x => x.id === h), `${id}: tick for an existing homework`)
    }
    // the rehearsal learners: all three profiles, and their logins match what Firebase will check
    const logins = read(dir, 'ficticio.logins.json'), users = read(mout, 'auth-import.json').users
    assert.deepEqual([...new Set(logins.map(l => l.role))].sort(), ['ativa', 'curso', 'inativa'])
    for (const l of logins) {
      const u = users.find(x => x.localId === l.id)
      assert.ok(u && firebaseAccepts(u, l.password), l.what)
      assert.equal(loginIdToEmail(l.typed), u.email, `typing "${l.typed}" reaches the account`)
    }
    assert.ok(logins.some(l => l.password.trim().length < 6) && logins.some(l => /[^\x00-\x7f]/.test(l.typed)))
    assert.ok(!existsSync(join(dir, '..', 'public')))
  }
})

test('synthetic export: sizes follow the profile (counts exact, items and bytes within 2×)', () => {
  const fam = (chaves, itensP50, itensMax, bytesP50, bytesMax) => ({ chaves, itensP50, itensMax, bytesP50, bytesMax })
  const P = { formato: 'talkscape-perfil-v1',
    alunas: { particulares: 60, curso: 25, inativas: 8, soUsuario: 20, usuarioEEmail: 10, soEmail: 55, usuarioNaoAscii: 4, semLogin: 0 },
    senhas: { hex: 70, textoPuro: 12, textoPuroCurta: 3, trocadas: 9, semSenha: 3, desconhecidas: 0 },
    tarefas: { itens: 240, feitas: 90 },
    chaves: { lv: fam(55, 0, 0, 4, 4), jsd: fam(50, 12, 80, 200, 1400), hw: fam(55, 4, 15, 400, 1900), fb: fam(40, 0, 0, 300, 2000), cq: fam(20, 3, 12, 300, 1500), diary: fam(45, 6, 40, 900, 7000), actScore: fam(300, 0, 0, 2, 3), hab: fam(40, 20, 120, 800, 5000), payments: fam(1, 300, 300, 40000, 40000), acts: fam(40, 4, 8, 700, 1600) },
    outrasChaves: 0 }
  const d = tmp(), pf = join(d, 'p.json'); writeFileSync(pf, JSON.stringify(P))
  const { out, r } = syn(pf); assert.equal(r.status, 0, r.stderr)
  const p2 = join(d, 'p2.json'); assert.equal(runIn(d, 'prepare.mjs', out, '--check-only', '--perfil', p2).status, 0)
  const Q = JSON.parse(readFileSync(p2, 'utf8'))
  assert.deepEqual(Q.alunas, P.alunas); assert.deepEqual(Q.senhas, P.senhas); assert.equal(Q.tarefas.feitas, P.tarefas.feitas)
  assert.ok(Math.abs(Q.tarefas.itens - P.tarefas.itens) <= P.tarefas.itens * 0.25)
  const within2 = (a, b, what) => assert.ok(b <= Math.max(2 * a, a + 40) && b >= a / 2, `${what}: ${a} → ${b}`)
  for (const [f, v] of Object.entries(P.chaves)) {
    const w = Q.chaves[f]; assert.ok(w, f)
    assert.equal(w.chaves, v.chaves, `${f}: keys`); assert.equal(w.itensMax, v.itensMax, `${f}: max items`); assert.equal(w.itensP50, v.itensP50, `${f}: median items`)
    within2(v.bytesP50, w.bytesP50, `${f} bytes p50`); within2(v.bytesMax, w.bytesMax, `${f} bytes max`)
  }
})

test('no script runs firebase, deploys, imports or writes to a database by itself', () => {
  const dirs = ['scripts/migration', 'scripts']
  const files = dirs.flatMap(d => readdirSync(d).filter(f => /\.(mjs|js|cjs)$/.test(f)).map(f => join(d, f)))
  for (const f of files) {
    const code = readFileSync(f, 'utf8').split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n')
    // only `git check-ignore`/`git rev-parse` may be run as a program (prepare.mjs)
    for (const m of code.matchAll(/\b(execFileSync|execSync|spawnSync|spawn|exec|execFile|fork)\(([^,)]*)/g)) assert.equal(m[2].trim(), "'git'", `${f}: runs ${m[2]}`)
    assert.ok(!/firebase\s+(deploy|database:|auth:)|database:set|auth:import|firebase-admin|firebase-tools/.test(code), `${f} mentions a Firebase operation in code`)
  }
  // Offline scripts make no network request at all.
  for (const f of ['prepare.mjs', 'synthetic-export.mjs', 'auth-plan.mjs', 'check-db.mjs', 'tools.mjs', 'password-format.mjs', 'profile-schema.mjs', 'probe-classify.mjs'])
    assert.ok(!/fetch\(|https?\.request|node:https?'|node:net'/.test(readFileSync(join('scripts/migration', f), 'utf8')), f)
  // The two network scripts need the project to be named explicitly: no built-in key or URL.
  for (const f of ['verify-login.mjs', 'probe-rules.mjs']) assert.ok(!/AIza[0-9A-Za-z_-]{20,}|firebaseio\.com\//.test(readFileSync(join('scripts/migration', f), 'utf8')), `${f} has a built-in project`)
})

test('probe-rules and verify-login stop before any request when the project is not the one named', () => {
  const env = (extra) => ({ ...process.env, FIREBASE_AUTH_EMULATOR_HOST: '', ...extra })
  const probe = (extra, ...a) => spawnSync('node', ['scripts/migration/probe-rules.mjs', 'x', 'y', 'z', ...a], { encoding: 'utf8', env: env(extra) })
  const ENSAIO_KEY = JSON.parse(readFileSync('.env.ensaio', 'utf8').match(/^VITE_FIREBASE_CONFIG=(.*)$/m)[1]).apiKey
  let r = probe({ FIREBASE_API_KEY: ENSAIO_KEY, DATABASE_URL: 'https://talkscape-by-renata-default-rtdb.firebaseio.com' }, '--ensaio')
  assert.equal(r.status, 2); assert.match(r.stderr, /PARADO.*só roda no projeto talkscapensaio/)
  r = probe({ FIREBASE_API_KEY: 'AIzaOutraChave', DATABASE_URL: 'https://talkscapensaio-default-rtdb.firebaseio.com' }, '--ensaio')
  assert.equal(r.status, 2); assert.match(r.stderr, /exige a chave web do talkscapensaio/)
  r = probe({ FIREBASE_API_KEY: ENSAIO_KEY, DATABASE_URL: 'https://talkscapensaio-default-rtdb.europe-west1.firebasedatabase.app' }, '--ensaio')
  assert.equal(r.status, 2); assert.match(r.stderr, /diferente da de .env.ensaio/)
  r = probe({ FIREBASE_API_KEY: ENSAIO_KEY, DATABASE_URL: 'https://exemplo.com/banco' }); assert.equal(r.status, 2); assert.match(r.stderr, /não reconheço o banco/)
  r = probe({ FIREBASE_API_KEY: ENSAIO_KEY, DATABASE_URL: 'http://127.0.0.1:9000?ns=talkscapensaio-default-rtdb' }); assert.equal(r.status, 2); assert.match(r.stderr, /emulador/)
  r = probe({ FIREBASE_API_KEY: '', DATABASE_URL: '' }); assert.equal(r.status, 2)
  const v = spawnSync('node', ['scripts/migration/verify-login.mjs', 'a@example.com', 'x'], { encoding: 'utf8', env: env({ FIREBASE_API_KEY: '' }) })
  assert.equal(v.status, 2); assert.match(v.stderr, /Defina FIREBASE_API_KEY/)
})

// ---- never overwrite: synthetic-export.mjs and prepare.mjs --perfil ----
// The race "a file appears after the script checked that it does not exist"
// is simulated by tests/migration/helpers/simulate-race.cjs (a test-only
// preload, no symbolic links, no special privileges), so it runs the same on
// Linux, macOS and Windows.
const RACE_HOOK = resolve('tests/migration/helpers/simulate-race.cjs')
const FOREIGN = 'ARQUIVO DE OUTRO PROCESSO — não pode ser sobrescrito nem apagado'
const runWithRace = (raceFile, cwd, script, ...args) => spawnSync('node', ['--require', RACE_HOOK, join(ROOT, 'scripts/migration', script), ...args], {
  encoding: 'utf8', cwd, env: { ...process.env, RACE_FILE: raceFile, RACE_CONTENT: FOREIGN },
})

test('synthetic export never overwrites: the export, both logins files, or the profile itself', () => {
  const d = tmp(), out = join(d, 'f.json'), logins = join(d, 'f.logins.json'), todas = join(d, 'f.todas.logins.json')
  const gen = (...a) => run('synthetic-export.mjs', ...a)
  for (const existing of [out, logins, todas]) {
    for (const f of [out, logins, todas]) rmSync(f, { force: true })
    writeFileSync(existing, 'ANTES')
    const r = gen(out)
    assert.equal(r.status, 1, existing); assert.match(r.stderr, /já existe/)
    assert.equal(readFileSync(existing, 'utf8'), 'ANTES', 'left untouched')
    for (const f of [out, logins, todas].filter(f => f !== existing)) assert.ok(!existsSync(f), `${f} not created`)
  }
  for (const f of [out, logins, todas]) rmSync(f, { force: true })
  // destination = the profile being read (directly, or through a logins file name)
  const p = join(d, 'p.json'); runIn(d, 'prepare.mjs', resolve(FIXTURE), '--check-only', '--perfil', p)
  const perfilBefore = readFileSync(p, 'utf8')
  let r = gen(p, '--perfil', p); assert.equal(r.status, 1); assert.match(r.stderr, /seria o próprio perfil/)
  const asLogins = join(d, 'q.logins.json'); writeFileSync(asLogins, perfilBefore)
  r = gen(join(d, 'q.json'), '--perfil', asLogins); assert.equal(r.status, 1); assert.match(r.stderr, /seria o próprio perfil/)
  assert.equal(readFileSync(p, 'utf8'), perfilBefore); assert.equal(readFileSync(asLogins, 'utf8'), perfilBefore)
  assert.ok(!existsSync(join(d, 'q.json')))
  // A file that appears AFTER the existence check, just before the writes (another
  // process): for each of the three outputs, exclusive creation refuses it, the
  // other process's file is neither overwritten nor deleted, and whatever this
  // run had already created is removed.
  const all = [out, logins, todas]
  for (const raced of all) {
    for (const f of all) rmSync(f, { force: true })
    r = runWithRace(raced, d, 'synthetic-export.mjs', out)
    assert.equal(r.status, 1, `${raced}: ${r.stderr}`); assert.match(r.stderr, /o arquivo já existe.*Nada foi gravado/)
    assert.equal(readFileSync(raced, 'utf8'), FOREIGN, `${raced}: the other process's file is intact`)
    for (const f of all.filter(f => f !== raced)) assert.ok(!existsSync(f), `${raced}: ${f} was not left behind`)
  }
  for (const f of all) rmSync(f, { force: true })
  // and with free destinations it works
  assert.equal(gen(out).status, 0); assert.ok([out, logins, todas].every(f => existsSync(f)))
})

test('prepare --check-only --perfil never overwrites an existing file', () => {
  const d = tmp(), p = join(d, 'perfil.json')
  writeFileSync(p, 'ANTES')
  let r = runIn(d, 'prepare.mjs', resolve(FIXTURE), '--check-only', '--perfil', p)
  assert.equal(r.status, 1); assert.match(r.stderr, /já existe/); assert.equal(readFileSync(p, 'utf8'), 'ANTES')
  // a profile file that appears AFTER the existence check (another process):
  // refused by the exclusive creation, the other file is left exactly as it was
  const raced = join(d, 'perfil-corrida.json')
  r = runWithRace(raced, d, 'prepare.mjs', resolve(FIXTURE), '--check-only', '--perfil', raced)
  assert.equal(r.status, 1, r.stderr); assert.match(r.stderr, /o arquivo já existe/)
  assert.equal(readFileSync(raced, 'utf8'), FOREIGN)
  assert.ok(!/Perfil .* gravado/.test(r.stdout), 'does not claim to have written it')
  // a new name works, once
  const q = join(d, 'novo.json')
  assert.equal(runIn(d, 'prepare.mjs', resolve(FIXTURE), '--check-only', '--perfil', q).status, 0)
  const first = readFileSync(q, 'utf8')
  assert.equal(runIn(d, 'prepare.mjs', resolve(FIXTURE), '--check-only', '--perfil', q).status, 1)
  assert.equal(readFileSync(q, 'utf8'), first)
})

test('the race simulation is real: without it the same scripts write normally, and the hook is test-only', () => {
  // Control: the hook changes nothing when RACE_FILE is not set, so the refusals above come from the scripts.
  const d = tmp()
  const ok = spawnSync('node', ['--require', RACE_HOOK, join(ROOT, 'scripts/migration/synthetic-export.mjs'), join(d, 'f.json')], { encoding: 'utf8', cwd: d, env: { ...process.env, RACE_FILE: '' } })
  assert.equal(ok.status, 0, ok.stderr); assert.ok(existsSync(join(d, 'f.todas.logins.json')))
  // No script loads the hook.
  for (const f of readdirSync('scripts/migration')) assert.ok(!readFileSync(join('scripts/migration', f), 'utf8').includes('simulate-race'), f)
  // Cross-platform guard: no migration test creates symbolic links (EPERM on Windows
  // without Developer Mode or admin rights). The pattern is split so this line does not match itself.
  // The ONE exception is optional-links.test.mjs: extra coverage that runs only where the
  // system lets an ordinary user create links, and is not needed for the coverage above.
  const link = new RegExp('sym' + 'link', 'i'), OPTIONAL = 'optional-links.test.mjs'
  const testFiles = ['tests/migration', 'tests/migration/helpers'].flatMap(dir => readdirSync(dir).filter(f => /\.(c|m)?js$/.test(f)).map(f => join(dir, f)))
  assert.ok(testFiles.some(f => f.endsWith('simulate-race.cjs')) && testFiles.some(f => f.endsWith('migration.test.mjs')) && testFiles.some(f => f.endsWith(OPTIONAL)))
  for (const f of testFiles.filter(f => !f.endsWith(OPTIONAL))) assert.ok(!link.test(readFileSync(f, 'utf8')), `${f} must not use symbolic links`)
})

test('every write of the generator, and the profile write, use exclusive creation (flag "wx")', () => {
  // Exclusive creation is what refuses a destination that already exists at the moment of
  // writing (O_CREAT|O_EXCL: also an existing link, which is never followed). The race tests
  // above prove it works at run time; this pins it in the code.
  const gen = readFileSync('scripts/migration/synthetic-export.mjs', 'utf8')
  const genWrites = gen.split('\n').filter(l => /writeFileSync\(/.test(l) && !/^\s*\/\//.test(l) && !/^import /.test(l))
  assert.ok(genWrites.length >= 1)
  for (const l of genWrites) assert.match(l, /\{ flag: 'wx' \}/, l.trim())
  const prep = readFileSync('scripts/migration/prepare.mjs', 'utf8')
  const perfilWrites = prep.split('\n').filter(l => /writeFileSync\(perfilPath/.test(l))
  assert.equal(perfilWrites.length, 1); assert.match(perfilWrites[0], /\{ flag: 'wx' \}/)
})

test('synthetic export refuses destinations in public/, dist/ and src/, and leaves nothing there', () => {
  const before = publishedSnapshot()
  const outs = [...PUBLISHED.map(d => join(d, `${uniqueName('ficticio')}.json`)), join('public', 'icons', `${uniqueName('ficticio-sub')}.json`),
    resolve('public', `${uniqueName('ficticio-abs')}.json`), join('scripts', '..', 'public', `${uniqueName('ficticio-rel')}.json`)]
  const all = outs.flatMap(o => { const stem = o.replace(/\.json$/, ''); return [o, `${stem}.logins.json`, `${stem}.todas.logins.json`] })
  try {
    for (const out of outs) {
      const r = run('synthetic-export.mjs', out)
      assert.equal(r.status, 1, out); assert.match(r.stderr, PUBLISHED_REFUSAL, out)
    }
    for (const f of all) assert.ok(!existsSync(f), `${f} must not be created`)
  } finally { for (const f of all) rmSync(f, { force: true }) }
  assert.deepEqual(publishedSnapshot(), before, 'nothing left in public/, dist/ or src/')
  // control: outside those folders the same generator writes normally
  const d = tmp(); assert.equal(runIn(d, 'synthetic-export.mjs', join(d, 'ficticio.json')).status, 0)
})

test('perfil.json has exactly one text value (the format id), and the docs describe it that way', () => {
  const d = tmp(), p = join(d, 'perfil.json')
  assert.equal(runIn(d, 'prepare.mjs', resolve(FIXTURE), '--check-only', '--perfil', p).status, 0)
  const strings = []
  const walk = v => (v && typeof v === 'object' ? Object.values(v).forEach(walk) : typeof v === 'string' && strings.push(v))
  walk(JSON.parse(readFileSync(p, 'utf8')))
  assert.deepEqual(strings, ['talkscape-perfil-v1'])
  // Wherever the profile is described, it is not called "numbers only".
  const files = ['docs/ENSAIO.md', 'docs/SECURITY.md', 'README.md', ...readdirSync('scripts/migration').map(f => join('scripts/migration', f))]
  for (const f of files) {
    const text = readFileSync(f, 'utf8')
    assert.ok(!/s[óo] (tem |com )?n[úu]meros|apenas n[úu]meros|somente n[úu]meros|numbers[- ]only/i.test(text), `${f} still says the profile is numbers only`)
  }
  for (const f of ['docs/ENSAIO.md', 'docs/SECURITY.md']) assert.match(readFileSync(f, 'utf8'), /talkscape-perfil-v1/, f)
})

test('the minimum Node version is declared in package.json, stated in the docs, and met by this Node', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
  const m = /^>=(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(pkg.engines?.node || '')
  assert.ok(m, 'package.json must declare engines.node as ">=X[.Y[.Z]]"')
  const min = [m[1], m[2] || 0, m[3] || 0].map(Number), cur = process.versions.node.split('.').map(Number)
  const i = [0, 1, 2].find(k => cur[k] !== min[k])
  assert.ok(i === undefined || cur[i] > min[i], `this Node is ${process.versions.node}; the project requires ${pkg.engines.node} (see README, "Requirements")`)
  for (const f of ['README.md', 'docs/SECURITY.md', 'docs/ENSAIO.md']) assert.ok(readFileSync(f, 'utf8').includes(`Node ${m[1]}`), `${f} must state the minimum (Node ${m[1]})`)
  assert.ok(!/Node 18\+/.test(readFileSync('docs/SECURITY.md', 'utf8')), 'docs/SECURITY.md still says Node 18+')
})

// Keep this test LAST: it compares with the listing taken before any test ran.
test('no test left any file in public/, dist/ or src/', () => {
  assert.deepEqual(publishedSnapshot(), PUBLISHED_AT_START)
})
