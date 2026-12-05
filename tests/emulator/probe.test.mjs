// The rules probe (scripts/migration/probe-rules.mjs) against the emulators,
// as project "talkscapensaio" with FICTITIOUS data from synthetic-export.mjs.
//  1. With the real rules, every check passes for an active, an inactive and a
//     course learner, in safe mode and in --ensaio mode.
//  2. With rules broken on purpose (one defect each), the probe FAILS and names
//     the defect — so a passing probe means something.
// Run: npm run test:probe (starts and stops the emulators). Never touches a real project.
import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync, execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PROJECT = 'talkscapensaio', NS = `${PROJECT}-default-rtdb`
const AUTH = 'http://127.0.0.1:9099', DB = 'http://127.0.0.1:9000'
const KEY = JSON.parse(readFileSync('.env.ensaio', 'utf8').match(/^VITE_FIREBASE_CONFIG=(.*)$/m)[1]).apiKey
const RULES = readFileSync('database.rules.json', 'utf8')
const admin = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }
const dbAdmin = async (method, path, body) => {
  const r = await fetch(`${DB}/${path}.json?ns=${NS}`, { method, headers: admin, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`admin ${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json()
}
const loadRules = async text => {
  const r = await fetch(`${DB}/.settings/rules.json?ns=${NS}`, { method: 'PUT', headers: { Authorization: 'Bearer owner' }, body: text })
  if (!r.ok) throw new Error('rules: ' + await r.text())
}

let tree, logins, LOGINS_FILE
const L = {}
const reseed = () => dbAdmin('PUT', '', { talkscape_v1: tree })
before(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ts-probe-'))
  execFileSync('node', ['scripts/migration/synthetic-export.mjs', join(dir, 'f.json')], { stdio: 'ignore' })
  execFileSync('node', ['scripts/migration/prepare.mjs', join(dir, 'f.json'), join(dir, 'out')], { stdio: 'ignore' })
  tree = JSON.parse(readFileSync(join(dir, 'out', 'talkscape_v1.json'), 'utf8'))
  LOGINS_FILE = join(dir, 'f.logins.json')
  logins = JSON.parse(readFileSync(LOGINS_FILE, 'utf8'))
  L.ativa = logins.find(l => l.login === 'canario.teste')
  L.outra = logins.find(l => l.login === 'legado.teste')
  L.inativa = logins.find(l => l.role === 'inativa')
  L.curso = logins.find(l => l.role === 'curso')
  // The Auth emulator does not check imported SHA-256 hashes, so accounts get raw passwords here.
  const auth = JSON.parse(readFileSync(join(dir, 'out', 'auth-import.json'), 'utf8')).users
  await fetch(`${AUTH}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' })
  const users = logins.map(l => ({ localId: l.id, email: auth.find(u => u.localId === l.id).email, rawPassword: l.password }))
  const r = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:batchCreate`, { method: 'POST', headers: admin, body: JSON.stringify({ users }) })
  assert.ok(r.ok, await r.text())
  await loadRules(RULES); await reseed()
})

const probe = (who, ...flags) => spawnSync('node', ['scripts/migration/probe-rules.mjs', L[who].typed, L[who].password, (who === 'outra' ? L.ativa : L.outra).id, ...flags], {
  encoding: 'utf8',
  env: { ...process.env, FIREBASE_API_KEY: KEY, DATABASE_URL: `${DB}?ns=${NS}`, FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099' },
})
const failures = r => r.stdout.split('\n').filter(l => l.startsWith('FALHOU'))

test('real rules: active, inactive and course learners — every check passes (safe and --ensaio)', async () => {
  for (const who of ['ativa', 'inativa', 'curso']) for (const flags of [[], ['--ensaio']]) {
    const r = probe(who, ...flags)
    assert.equal(r.status, 0, `${who} ${flags}: ${failures(r).join('\n') || r.stderr}`)
    assert.match(r.stdout, new RegExp(`Perfil da aluna: ${who}`))
    assert.match(r.stdout, /Projeto: talkscapensaio/)
  }
  // the probe's real changes were all refused or undone: the data is as seeded
  const now = await dbAdmin('GET', 'talkscape_v1')
  assert.deepEqual(now.users[L.ativa.id][`hw_${L.ativa.id}`], tree.users[L.ativa.id][`hw_${L.ativa.id}`])
  assert.deepEqual(now.students[L.ativa.id], tree.students[L.ativa.id])
  assert.equal(await dbAdmin('GET', 'roles'), null)
})

test('--logins/--como/--outra: the probe takes login, password and the other id from the generator file', () => {
  const r = spawnSync('node', ['scripts/migration/probe-rules.mjs', '--logins', LOGINS_FILE, '--como', 'joão.teste', '--outra', 'legado.teste', '--ensaio'], {
    encoding: 'utf8', env: { ...process.env, FIREBASE_API_KEY: KEY, DATABASE_URL: `${DB}?ns=${NS}`, FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099' },
  })
  assert.equal(r.status, 0, failures(r).join('\n') || r.stderr)
  for (const role of ['inativa', 'curso']) {
    const q = spawnSync('node', ['scripts/migration/probe-rules.mjs', '--logins', LOGINS_FILE, '--como', role, '--outra', 'canario.teste', '--ensaio'], {
      encoding: 'utf8', env: { ...process.env, FIREBASE_API_KEY: KEY, DATABASE_URL: `${DB}?ns=${NS}`, FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099' },
    })
    assert.equal(q.status, 0, failures(q).join('\n') || q.stderr); assert.match(q.stdout, new RegExp(`Perfil da aluna: ${role}`))
  }
})

test('--ensaio refuses a database of another project even on the emulator', () => {
  const r = spawnSync('node', ['scripts/migration/probe-rules.mjs', L.ativa.typed, L.ativa.password, L.outra.id, '--ensaio'], {
    encoding: 'utf8', env: { ...process.env, FIREBASE_API_KEY: KEY, DATABASE_URL: `${DB}?ns=talkscape-by-renata-default-rtdb`, FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099' },
  })
  assert.equal(r.status, 2); assert.match(r.stderr, /PARADO/)
})

// Each broken rule set: [description, how to break database.rules.json, who probes, flags, the check that must fail]
const BROKEN = [
  ['banco aberto (.read/.write true)', () => '{"rules":{".read":true,".write":true}}', 'ativa', [], /ler a base inteira/],
  ['enunciados (hw_) graváveis pela aluna', t => t.replace("$key === 'hwd_' + $id ||", "$key === 'hwd_' + $id || $key === 'hw_' + $id ||"), 'ativa', [], /regravar os enunciados das tarefas/],
  ['enunciados (hw_) graváveis — modo --ensaio', t => t.replace("$key === 'hwd_' + $id ||", "$key === 'hwd_' + $id || $key === 'hw_' + $id ||"), 'ativa', ['--ensaio'], /alterar o texto de um enunciado/],
  ['hwd_ sem validação de tipo', t => t.replace(/"\.validate": "!\$key\.beginsWith\('hwd_'\) \|\| newData\.hasChildren\(\)",\s*"\$item": \{ "\.validate": "!\$key\.beginsWith\('hwd_'\) \|\| newData\.isBoolean\(\)" \}/, '"$item": {}'), 'ativa', ['--ensaio'], /hwd_ com texto em vez de verdadeiro\/falso/],
  ['aluna inativa lê o conteúdo', t => t.replace(/("content": \{[\s\S]*?"\.read": )"[^"]*"/, '$1"auth != null"'), 'inativa', [], /ler o conteúdo das jornadas/],
  ['aluna inativa grava progresso', t => t.replace(" && ((root.child('talkscape_v1/students/' + $id).exists() && root.child('talkscape_v1/students/' + $id + '/active').val() !== false) || root.child('talkscape_v1/courseStudents/' + $id + '/active').val() === true)", ''), 'inativa', [], /regravar o próprio progresso/],
  ['aluna lê a pasta de outra aluna', t => t.replace(/("users": \{\s*"\$id": \{[\s\S]*?"\.read": )"auth != null && auth\.uid === \$id"/, '$1"auth != null"'), 'ativa', [], /ler a pasta de outra aluna/],
  ['aluna apaga o próprio perfil', t => t.replace(/("students": \{\s*"\$id": \{[\s\S]*?"\.write": )"[^"]*"/, '$1"auth != null && auth.uid === $id"'), 'ativa', ['--ensaio'], /apagar o próprio perfil/],
  ['aluna grava o próprio papel', t => t.replace(/("roles": \{\s*"\$uid": \{[\s\S]*?"\.write": )false/, '$1"auth != null && auth.uid === $uid"'), 'ativa', [], /regravar o próprio papel/],
]

for (const [what, breakIt, who, flags, mustFail] of BROKEN) {
  test(`broken rules are caught: ${what}`, async () => {
    const broken = breakIt(RULES)
    assert.notEqual(broken, RULES, 'the test really changed the rules')
    await reseed(); await loadRules(broken)
    try {
      const r = probe(who, ...flags)
      assert.equal(r.status, 1, `the probe should fail:\n${r.stdout}\n${r.stderr}`)
      assert.ok(failures(r).some(l => mustFail.test(l)), `expected a FALHOU line matching ${mustFail}; got:\n${failures(r).join('\n')}`)
      assert.match(r.stdout, /NÃO siga adiante/)
      if (flags.includes('--ensaio')) {
        // whatever the broken rule let through was put back
        const now = await dbAdmin('GET', `talkscape_v1/users/${L[who].id}`)
        assert.deepEqual(now?.[`hw_${L[who].id}`] ?? null, tree.users[L[who].id]?.[`hw_${L[who].id}`] ?? null, 'statements restored')
      }
    } finally { await loadRules(RULES) }
  })
}
