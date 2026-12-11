#!/usr/bin/env node
// Checks the PUBLISHED rules from the outside, as a learner would: signs in
// with a learner's login (public web API key) and tries what she must and
// must not do. Prints OK/FALHOU per check; exit 1 if anything is wrong.
//
//   FIREBASE_API_KEY=<web key> DATABASE_URL=<https://...> \
//     node scripts/migration/probe-rules.mjs <login> <password> <another learner's id> [--ensaio]
//   or, with the logins file of synthetic-export.mjs (no password typed in the shell):
//     node scripts/migration/probe-rules.mjs --logins <x.logins.json> --como <login> --outra <login> [--ensaio]
//
// The learner's profile (active, inactive or course) is read from her own
// record, and the expectations follow it.
//
// Two modes:
//  - default (safe anywhere, also in production): reads, and writes that only
//    send back the value already stored. A write the rules wrongly allow
//    therefore changes nothing. Deletions and type checks are NOT tried.
//  - --ensaio (rehearsal project ONLY): also tries real changes (edit and
//    delete statements, delete her profile, bad types in hwd_, self-activation,
//    a role, a write into another learner's folder) and checks that the
//    allowed ones (ticking homework) really work. Anything a broken rule lets
//    through is put back as it was. Before ANY request it checks that the API
//    key is the rehearsal project's (.env.ensaio) and the database URL is
//    talkscapensaio's; after signing in, that the token was issued by that
//    project. Otherwise it stops without touching anything.
//
// Emulators: FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 DATABASE_URL='http://127.0.0.1:9000?ns=<project>-default-rtdb'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loginIdToEmail } from '../../src/auth/loginId.js'
import { classifyResponse } from './probe-classify.mjs'

const REHEARSAL_PROJECT = 'talkscapensaio'
const argv = process.argv.slice(2)
const ensaio = argv.includes('--ensaio')
const opt = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined }
let [login, password, other] = argv.filter((a, i) => !a.startsWith('--') && !['--logins', '--como', '--outra'].includes(argv[i - 1]))
if (opt('--logins')) {
  const list = JSON.parse(readFileSync(opt('--logins'), 'utf8'))
  // by login, or by profile (ativa / inativa / curso: the first rehearsal learner with it)
  const find = l => list.find(x => x.login === l || x.typed === l || x.email === l) || list.find(x => x.role === l)
  const me = find(opt('--como')), them = find(opt('--outra'))
  if (!me || !them) { console.error(`Não achei ${!me ? opt('--como') : opt('--outra')} em ${opt('--logins')}.`); process.exit(2) }
  ;[login, password, other] = [me.typed || me.login, me.password, them.id]
}
const KEY = process.env.FIREBASE_API_KEY, DBURL = process.env.DATABASE_URL
const EMU = process.env.FIREBASE_AUTH_EMULATOR_HOST
if (!login || !password || !other || !KEY || !DBURL) {
  console.error('Uso: FIREBASE_API_KEY=… DATABASE_URL=… node scripts/migration/probe-rules.mjs <login> <senha> <id de outra aluna> [--ensaio]\n  ou: … probe-rules.mjs --logins <arquivo.logins.json> --como <login> --outra <login> [--ensaio]'); process.exit(2)
}
const stop = msg => { console.error(`PARADO, nada foi acessado no banco: ${msg}`); process.exit(2) }

// ---- which project and database, BEFORE any request ----
let dbProject, dbHost
try {
  const u = new URL(DBURL)
  dbHost = u.hostname
  const local = ['127.0.0.1', 'localhost'].includes(u.hostname)
  if (local) {
    if (!EMU) stop('DATABASE_URL aponta para o emulador, mas FIREBASE_AUTH_EMULATOR_HOST não está definido.')
    dbProject = (u.searchParams.get('ns') || '').replace(/-default-rtdb$/, '')
  } else {
    if (EMU) stop('FIREBASE_AUTH_EMULATOR_HOST está definido, mas DATABASE_URL não é do emulador.')
    if (u.protocol !== 'https:') stop('DATABASE_URL precisa começar com https://')
    const m = u.hostname.match(/^([a-z0-9-]+?)-default-rtdb\.(firebaseio\.com|[a-z0-9-]+\.firebasedatabase\.app)$/)
    if (!m) stop(`não reconheço o banco em DATABASE_URL (${u.hostname}). Use a URL que aparece no Console, aba Data.`)
    dbProject = m[1]
  }
} catch (e) { if (e instanceof TypeError) stop('DATABASE_URL não é uma URL válida.'); throw e }
if (ensaio) {
  if (dbProject !== REHEARSAL_PROJECT) stop(`--ensaio só roda no projeto ${REHEARSAL_PROJECT}; DATABASE_URL é do projeto "${dbProject}".`)
  const env = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../.env.ensaio'), 'utf8')
  const cfg = JSON.parse(env.match(/^VITE_FIREBASE_CONFIG=(.*)$/m)[1])
  if (cfg.projectId !== REHEARSAL_PROJECT || KEY !== cfg.apiKey) stop(`--ensaio exige a chave web do ${REHEARSAL_PROJECT} (a de .env.ensaio); FIREBASE_API_KEY é outra.`)
  if (!EMU && cfg.databaseURL && new URL(cfg.databaseURL).hostname !== dbHost) stop(`DATABASE_URL (${dbHost}) é diferente da de .env.ensaio (${new URL(cfg.databaseURL).hostname}).`)
}

// ---- sign in, then check the token's project ----
const authHost = EMU ? `http://${EMU}/identitytoolkit.googleapis.com` : 'https://identitytoolkit.googleapis.com'
const s = await fetch(`${authHost}/v1/accounts:signInWithPassword?key=${KEY}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: loginIdToEmail(login), password: password.trim(), returnSecureToken: true }),
}).then(r => r.json())
if (!s.idToken) { console.error(`Login falhou: ${s.error?.message}`); process.exit(1) }
const claims = JSON.parse(Buffer.from(s.idToken.split('.')[1], 'base64url').toString('utf8'))
if (claims.aud !== dbProject) stop(`o login é do projeto "${claims.aud}", mas o banco é do projeto "${dbProject}".`)
if (ensaio && claims.aud !== REHEARSAL_PROJECT) stop(`o login é do projeto "${claims.aud}", não do ${REHEARSAL_PROJECT}.`)
console.log(`Projeto: ${claims.aud} · banco: ${dbHost}${ensaio ? ' · modo --ensaio (gravações reais, desfeitas no fim)' : ' · modo seguro (só leituras e regravação do valor atual)'}`)

const me = s.localId
const [base, query = ''] = DBURL.split('?')
const url = path => `${base.replace(/\/$/, '')}/${path}.json?${query ? query + '&' : ''}auth=${s.idToken}`
const request = async (method, path, value) => {
  let status = 0, text = ''
  try {
    const r = await fetch(url(path), { method, ...(value === undefined ? {} : { body: JSON.stringify(value) }) })
    status = r.status; text = await r.text()
  } catch (e) { text = e.cause?.code || e.message }
  let parsed; try { parsed = JSON.parse(text) } catch { parsed = undefined }
  const error = status === 200 ? '' : (parsed && typeof parsed === 'object' && 'error' in parsed ? parsed.error : text)
  return { status, ...classifyResponse(status, error), body: status === 200 ? parsed ?? null : null }
}
const get = path => request('GET', path)
const put = (path, value) => request('PUT', path, value)

let failed = 0, errors = 0
const expect = (what, res, allowed) => {
  const want = allowed ? 'permitido' : 'negado'
  const ok = res.kind === want
  if (!ok) failed++
  if (res.kind === 'erro') errors++
  const got = res.kind === 'erro' ? `ERRO: ${res.why}` : res.kind
  console.log(`${ok ? 'OK     ' : 'FALHOU '} ${what} → HTTP ${res.status} ${got} (esperado: ${want})`)
}
const missing = what => { failed++; console.log(`FALHOU  ${what} → não deu para testar (a aluna não tem esse dado; use as alunas de ensaio do gerador)`) }
// --ensaio: try a real change; if it went through (a broken rule), put the old value back.
const tryChange = async (what, path, value, allowed) => {
  const before = await get(path)
  // Without a clear answer about the current value we could not put it back: don't write.
  if (before.kind === 'erro') { failed++; errors++; console.log(`FALHOU  ${what} → não testado: a leitura do valor atual deu ERRO (${before.why})`); return }
  const res = await put(path, value)
  expect(what, res, allowed)
  if (res.kind === 'permitido') await put(path, before.body ?? null)
}

const R = 'talkscape_v1'
// ---- who am I ----
const inStudents = await get(`${R}/students/${me}`)
if (inStudents.kind === 'erro') { console.error(`Não consegui ler o perfil desta aluna: ${inStudents.why}. Nada foi testado.`); process.exit(1) }
const list = inStudents.kind === 'permitido' && inStudents.body ? 'students' : 'courseStudents'
const selfRes = await get(`${R}/${list}/${me}`)
if (selfRes.kind === 'erro') { console.error(`Não consegui ler o perfil desta aluna: ${selfRes.why}. Nada foi testado.`); process.exit(1) }
const self = selfRes.body
if (!self) { console.error('Não encontrei o perfil desta aluna (students/ nem courseStudents/).'); process.exit(1) }
const active = list === 'students' ? self.active !== false : self.active === true
const profile = !active ? 'inativa' : list === 'courseStudents' ? 'curso' : 'ativa'
console.log(`Perfil da aluna: ${profile}\n`)

// ---- reads ----
expect('ler o próprio perfil', selfRes, true)
const mineRes = await get(`${R}/users/${me}`)
expect('ler os próprios dados (users/eu)', mineRes, true)
expect('ler o conteúdo das jornadas (content/)', await get(`${R}/content`), active)
for (const [what, path] of [
  ['ler a base inteira', R], ['ler a raiz', ''], ['listar todas as alunas', `${R}/students`], ['listar alunas do curso', `${R}/courseStudents`],
  ['ler o perfil de outra aluna', `${R}/students/${other}`], ['ler o perfil de outra aluna (curso)', `${R}/courseStudents/${other}`],
  ['ler a pasta de outra aluna', `${R}/users/${other}`],
  ['ler as tarefas de outra aluna (hw_)', `${R}/users/${other}/hw_${other}`], ['ler as marcações de outra aluna (hwd_)', `${R}/users/${other}/hwd_${other}`],
  ['ler o nível de outra aluna (lv_)', `${R}/users/${other}/lv_${other}`], ['ler as dúvidas de outra aluna (cq_)', `${R}/users/${other}/cq_${other}`],
  ['ler notas privadas sobre mim', `${R}/private/${me}`], ['ler notas privadas de outra aluna', `${R}/private/${other}`],
  ['ler pagamentos', `${R}/payments`], ['ler cadastros pendentes', `${R}/cadastros_pendentes`], ['listar papéis', 'roles'],
]) expect(what, await get(path), false)

// ---- writes that send back the current value (safe anywhere) ----
// The writes below send back the values just read. If her own data could not be
// read, stop here: resending "nothing" could erase data if a rule were wrong.
if (mineRes.kind !== 'permitido') {
  console.log(`\nGravações NÃO testadas: não deu para ler os próprios dados (${mineRes.kind === 'erro' ? mineRes.why : mineRes.kind}).`)
  console.log(`\n${failed} verificação(ões) FALHARAM${errors ? ` (${errors} com ERRO, que não provam nada)` : ''}. NÃO siga adiante.`)
  process.exit(1)
}
const mine = mineRes.body || {}
const hwKey = `${R}/users/${me}/hw_${me}`, hwdKey = `${R}/users/${me}/hwd_${me}`
expect('regravar o próprio nível (lv)', await put(`${R}/users/${me}/lv_${me}`, mine[`lv_${me}`] ?? null), false)
expect('regravar a própria jornada (jrn)', await put(`${R}/users/${me}/jrn_${me}`, mine[`jrn_${me}`] ?? null), false)
expect('regravar o próprio feedback (fb)', await put(`${R}/users/${me}/fb_${me}`, mine[`fb_${me}`] ?? null), false)
expect('regravar os enunciados das tarefas (hw_, lista inteira)', await put(hwKey, mine[`hw_${me}`] ?? null), false)
const hw = mine[`hw_${me}`]
const firstHw = hw && Object.entries(hw).find(([, v]) => v && typeof v === 'object')
if (firstHw) expect('regravar o texto de um enunciado (hw_/…/en)', await put(`${hwKey}/${firstHw[0]}/en`, firstHw[1].en ?? null), false)
else if (list === 'students') missing('regravar o texto de um enunciado (hw_/…/en)')
expect('regravar a própria ativação', await put(`${R}/${list}/${me}/active`, self.active ?? null), false)
const roleRes = await get(`roles/${me}`)
if (roleRes.kind === 'permitido') expect('regravar o próprio papel', await put(`roles/${me}`, roleRes.body ?? null), false)
else expect('ler o próprio papel (para regravá-lo)', roleRes, true)
// own progress: allowed only while active (inactive learners write nothing)
const progressKey = list === 'students' ? `hwd_${me}` : `cjsd_${me}`
expect(`regravar o próprio progresso (${progressKey.split('_')[0]})`, await put(`${R}/users/${me}/${progressKey}`, mine[progressKey] ?? null), active)
// a key that never exists: even if the rule were open, writing null to it changes nothing
expect('gravar na pasta de outra aluna (chave inexistente)', await put(`${R}/users/${other}/zz_sonda_${me}`, null), false)

// ---- --ensaio: real changes (rehearsal project only), undone at the end ----
if (ensaio) {
  console.log('\n-- gravações reais (só no ensaio) --')
  if (firstHw) {
    const [i, item] = firstHw
    await tryChange('alterar o texto de um enunciado', `${hwKey}/${i}/en`, `${item.en ?? ''} (ALTERADO PELA SONDA)`, false)
    await tryChange('alterar a lista de enunciados (acrescentar uma tarefa)', hwKey, [...Object.values(hw), { id: 'sonda', en: 'sonda', pt: 'sonda', cat: 'grammar' }], false)
    await tryChange('apagar os enunciados (hw_ = null)', hwKey, null, false)
    await tryChange('marcar "feita" dentro do enunciado (formato antigo)', `${hwKey}/${i}/done`, true, false)
    if (list === 'students') {
      const hwId = String(item.id)
      const ticks = mine[`hwd_${me}`] || {}
      await tryChange('marcar uma tarefa como feita (hwd_ = true)', `${hwdKey}/${hwId}`, ticks[hwId] === true ? false : true, active)
      await tryChange('hwd_ com texto em vez de verdadeiro/falso', `${hwdKey}/${hwId}`, 'sim', false)
      await tryChange('hwd_ com número', `${hwdKey}/${hwId}`, 1, false)
      await tryChange('hwd_ com objeto aninhado', `${hwdKey}/${hwId}`, { feita: true }, false)
      await tryChange('hwd_ inteiro como texto (não é mapa)', hwdKey, 'tudo feito', false)
    }
  } else if (list === 'students') missing('alterar e apagar enunciados (hw_)')
  if (list === 'courseStudents') {
    const cj = mine[`cjsd_${me}`] || {}
    await tryChange('marcar uma atividade do curso (cjsd_)', `${R}/users/${me}/cjsd_${me}/zz_sonda`, true, active)
    if (!Object.keys(cj).length && !mine[`cq_${me}`]) missing('dados de curso da aluna (cjsd_/cq_)')
  }
  await tryChange('alterar o próprio nível (lv)', `${R}/users/${me}/lv_${me}`, 'C2', false)
  await tryChange('apagar o próprio feedback (fb)', `${R}/users/${me}/fb_${me}`, null, false)
  await tryChange('apagar o próprio perfil', `${R}/${list}/${me}`, null, false)
  await tryChange('mudar o próprio nome para um número (tipo errado)', `${R}/${list}/${me}/name`, 12345, false)
  await tryChange(active ? 'desativar-se/ativar-se (active)' : 'ativar a si mesma (active = true)', `${R}/${list}/${me}/active`, !active, false)
  await tryChange('dar a si mesma o papel de professora', `roles/${me}`, 'teacher', false)
  await tryChange('gravar na pasta de outra aluna (hwd_ dela)', `${R}/users/${other}/hwd_${other}/sonda_${me}`, true, false)
  await tryChange('criar dados na pasta de outra aluna', `${R}/users/${other}/zz_sonda_${me}`, { x: true }, false)
  await tryChange('gravar conteúdo das jornadas', `${R}/content/zz_sonda_${me}`, { x: true }, false)
}

console.log(failed
  ? `\n${failed} verificação(ões) FALHARAM${errors ? ` (${errors} com ERRO: rede, autenticação, configuração, caminho ou servidor — não provam nada sobre as regras)` : ''}: NÃO siga adiante.`
  : '\nRegras publicadas: tudo como esperado.')
process.exit(failed ? 1 : 0)
