#!/usr/bin/env node
// Post-migration check of the database. Offline: reads a dump of the WHOLE
// database (`firebase database:get / > after.json`, read-only) and checks:
//  - /roles has exactly one entry: the teacher's UID → "teacher";
//  - nothing exists at the root besides talkscape_v1 and roles;
//  - no password, hash or shared-password field survived anywhere;
//  - talkscape_v1 is exactly what prepare.mjs produced (skip with --allow-changes
//    once learners have started using the app);
//  - with --auth <auth-export.json>: every learner profile has its Firebase
//    Auth account, and no canary account is left.
//   node scripts/migration/check-db.mjs <after.json> <talkscape_v1.json> --teacher-uid <UID> [--auth auth-export.json] [--allow-changes]
import { readFileSync } from 'node:fs'

const args = process.argv.slice(2)
const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
const [dumpPath, preparedPath] = args.filter((a, i) => !a.startsWith('--') && !['--teacher-uid', '--auth'].includes(args[i - 1]))
const teacherUid = opt('--teacher-uid')
if (!dumpPath || !preparedPath || !teacherUid) { console.error('Usage: check-db.mjs <after.json> <talkscape_v1.json> --teacher-uid <UID> [--auth auth-export.json] [--allow-changes]'); process.exit(2) }

const dump = JSON.parse(readFileSync(dumpPath, 'utf8')) || {}
const prepared = JSON.parse(readFileSync(preparedPath, 'utf8'))
const fails = [], oks = []
const check = (cond, ok, bad) => (cond ? oks : fails).push(cond ? ok : bad)

// 1. roles
const roles = dump.roles || {}
check(Object.keys(roles).length === 1 && roles[teacherUid] === 'teacher',
  `roles: só ${teacherUid} = "teacher".`,
  `roles deveria ter só {"${teacherUid}": "teacher"}, mas tem ${JSON.stringify(roles)}.`)

// 2. nothing else at the root
const extraRoot = Object.keys(dump).filter(k => !['talkscape_v1', 'roles'].includes(k))
check(!extraRoot.length, 'raiz: só talkscape_v1 e roles.', `chaves inesperadas na raiz: ${extraRoot.join(', ')}.`)

// 3. no secrets left anywhere
const leaks = []
const walk = (v, path) => {
  if (!v || typeof v !== 'object') return
  for (const [k, c] of Object.entries(v)) {
    if (/^(password|senha|passwordHash|teacherPass)$/i.test(k) || k.startsWith('pwd_')) leaks.push(`${path}/${k}`)
    walk(c, `${path}/${k}`)
  }
}
walk(dump, '')
check(!leaks.length, 'nenhum campo de senha no banco.', `campos de senha encontrados: ${leaks.slice(0, 10).join(', ')}${leaks.length > 10 ? '…' : ''}`)

// 4. exactly what was prepared (RTDB drops empty values and may turn arrays into objects)
const rtdb = v => {
  if (Array.isArray(v)) v = Object.fromEntries(v.map((x, i) => [i, x]))
  if (v && typeof v === 'object') {
    const o = {}
    for (const k of Object.keys(v).sort()) { const c = rtdb(v[k]); if (c !== undefined) o[k] = c }
    return Object.keys(o).length ? o : undefined
  }
  return v === null ? undefined : v
}
const live = dump.talkscape_v1 || {}
if (!args.includes('--allow-changes')) {
  const same = JSON.stringify(rtdb(live)) === JSON.stringify(rtdb(prepared))
  check(same, 'talkscape_v1 é idêntico ao arquivo preparado.', 'talkscape_v1 DIFERE do arquivo preparado (importação incompleta ou alterada).')
}
const count = l => Object.keys(live[l] || {}).length
oks.push(`contagem: ${count('students')} particulares, ${count('courseStudents')} de curso, ${count('users')} pastas users/, ${count('private')} pastas private/, ${Object.keys(live.content || {}).length} itens em content/.`)

// 5. Auth accounts
const authPath = opt('--auth')
if (authPath) {
  const auth = JSON.parse(readFileSync(authPath, 'utf8')).users || []
  const uids = new Set(auth.map(u => u.localId))
  const ids = ['students', 'courseStudents'].flatMap(l => Object.keys(live[l] || {}))
  const missing = ids.filter(id => !uids.has(id))
  check(!missing.length, 'toda aluna tem conta no Authentication.', `alunas sem conta no Authentication: ${missing.join(', ')}.`)
  const canaries = auth.filter(u => String(u.localId).startsWith('migration-canary'))
  check(!canaries.length, 'nenhuma conta-canário restante.', `apague as contas-canário: ${canaries.map(u => u.localId).join(', ')}.`)
  check(uids.has(teacherUid), 'a conta da professora existe no Authentication.', `o UID ${teacherUid} não existe no Authentication.`)
}

for (const o of oks) console.log(`OK     ${o}`)
for (const f of fails) console.log(`FALHOU ${f}`)
console.log(fails.length ? `\n${fails.length} verificação(ões) falharam: NÃO reabra o app.` : '\nTudo certo.')
process.exit(fails.length ? 1 : 0)
