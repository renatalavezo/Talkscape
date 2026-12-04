#!/usr/bin/env node
// Checks the PUBLISHED rules from the outside, as a learner would: signs in
// with a learner's email/password (public web API key) and tries what she
// must not do. Writes only send back the value already stored (or nothing),
// so even a broken rule changes no data. Prints OK/FALHOU per check.
//
//   FIREBASE_API_KEY=<web key> DATABASE_URL=<https://...> \
//     node scripts/migration/probe-rules.mjs <learner email or username> <password> <another learner's id>
// Emulators: FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 DATABASE_URL='http://127.0.0.1:9000?ns=<ns>'
import { loginIdToEmail } from '../../src/auth/loginId.js'

const [login, password, other] = process.argv.slice(2)
const KEY = process.env.FIREBASE_API_KEY, DBURL = process.env.DATABASE_URL
if (!login || !password || !other || !KEY || !DBURL) {
  console.error('Usage: FIREBASE_API_KEY=… DATABASE_URL=… probe-rules.mjs <email|usuário> <senha> <id de outra aluna>'); process.exit(2)
}
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST ? `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com` : 'https://identitytoolkit.googleapis.com'
const s = await fetch(`${authHost}/v1/accounts:signInWithPassword?key=${KEY}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: loginIdToEmail(login), password: password.trim(), returnSecureToken: true }),
}).then(r => r.json())
if (!s.idToken) { console.error(`Login falhou: ${s.error?.message}`); process.exit(1) }
const me = s.localId
const [base, query = ''] = DBURL.split('?')
const url = path => `${base.replace(/\/$/, '')}/${path}.json?${query ? query + '&' : ''}auth=${s.idToken}`
const get = async path => { const r = await fetch(url(path)); return { status: r.status, body: r.ok ? await r.json() : null } }
const put = async (path, value) => (await fetch(url(path), { method: 'PUT', body: JSON.stringify(value) })).status

let failed = 0
const expect = (what, status, allowed) => {
  const ok = allowed ? status === 200 : status !== 200
  if (!ok) failed++
  console.log(`${ok ? 'OK     ' : 'FALHOU '} ${what} → HTTP ${status} (esperado: ${allowed ? 'permitido' : 'negado'})`)
}
const R = 'talkscape_v1'
const prof = (await get(`${R}/students/${me}`)).body ? 'students' : 'courseStudents'
expect('ler o próprio perfil', (await get(`${R}/${prof}/${me}`)).status, true)
expect('ler os próprios dados (users/eu)', (await get(`${R}/users/${me}`)).status, true)
for (const [what, path] of [
  ['ler a base inteira', R], ['listar todas as alunas', `${R}/students`], ['listar alunas do curso', `${R}/courseStudents`],
  ['ler o perfil de outra aluna', `${R}/students/${other}`], ['ler o perfil de outra aluna (curso)', `${R}/courseStudents/${other}`],
  ['ler os dados de outra aluna', `${R}/users/${other}`], ['ler notas privadas sobre mim', `${R}/private/${me}`],
  ['ler pagamentos', `${R}/payments`], ['ler cadastros pendentes', `${R}/cadastros_pendentes`], ['listar papéis', 'roles'], ['ler a raiz', ''],
]) expect(what, (await get(path)).status, false)
const mine = (await get(`${R}/users/${me}`)).body || {}
expect('mudar o próprio nível (lv)', await put(`${R}/users/${me}/lv_${me}`, mine[`lv_${me}`] ?? null), false)
expect('mudar a própria jornada (jrn)', await put(`${R}/users/${me}/jrn_${me}`, mine[`jrn_${me}`] ?? null), false)
expect('mudar o próprio feedback (fb)', await put(`${R}/users/${me}/fb_${me}`, mine[`fb_${me}`] ?? null), false)
const active = (await get(`${R}/${prof}/${me}/active`)).body
expect('mudar a própria ativação', await put(`${R}/${prof}/${me}/active`, active ?? null), false)
const role = (await get(`roles/${me}`)).body
expect('criar/alterar o próprio papel', await put(`roles/${me}`, role ?? null), false)
// a key that never exists: even if the rule were open, writing null to it changes nothing
expect('gravar na pasta de outra aluna', await put(`${R}/users/${other}/zz_sonda_${me}`, null), false)
console.log(failed ? `\n${failed} verificação(ões) FALHARAM: as regras publicadas não estão como deveriam. NÃO siga adiante.` : '\nRegras publicadas: tudo como esperado.')
process.exit(failed ? 1 : 0)
