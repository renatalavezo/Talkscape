#!/usr/bin/env node
// One-off migration of TalkScape to Firebase Authentication + per-owner data.
// Offline: reads a Realtime Database JSON export, writes files. It never
// connects to Firebase. See docs/SECURITY.md for the full cutover procedure.
//
//   node scripts/migration/prepare.mjs <export.json> [outDir]
//
// Outputs (outDir, default ./migration-output — git-ignored, contains password
// hashes and personal data: keep it private and delete it after the cutover):
//   canary.json          → import FIRST; then verify-login.mjs proves the hash settings work
//   canary-logins.json   → the throwaway canary emails/passwords to check (verify-login --file)
//   auth-import.json     → ALL accounts. Never imported directly: auth-plan.mjs compares it with
//                          what Firebase already has and writes to-import.json (only the missing
//                          ones), which is the file passed to firebase auth:import.
//   talkscape_v1.json    → Realtime Database console: import at /talkscape_v1
//   report.md            → what was migrated and what needs attention
//
// Local check of the REAL backup, before the rehearsal (docs/ENSAIO.md):
//
//   node scripts/migration/prepare.mjs <export.json> --check-only [--perfil <perfil.json>]
//
// Runs every check above but writes NOTHING except, if asked, perfil.json: a
// profile with integer counts and approximate sizes, plus the fixed format
// identifier "talkscape-perfil-v1" (see profile-schema.mjs), used to generate
// fictitious rehearsal data. It never overwrites an existing file. The output
// on screen has no names, emails, usernames, ids or passwords: only counts and
// problem types. The backup is only read.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { join, resolve, relative, dirname, isAbsolute } from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { RECORD_LISTS, pathForKey, isDroppedKey, cleanRecord } from '../../src/data/paths.js'
import { usernameToEmail, usernameProblem, canonicalUsername } from '../../src/auth/loginId.js'
import { classifyStoredPassword } from './password-format.mjs'
import { PROFILE_FORMAT, SECTIONS, FAMILIES, CONTENT, TOP_LEVEL, validateProfile, sizeStats } from './profile-schema.mjs'

const args = process.argv.slice(2)
const checkOnly = args.includes('--check-only')
const perfilAt = args.indexOf('--perfil')
const perfilPath = perfilAt >= 0 ? args[perfilAt + 1] : null
const positional = args.filter((a, i) => !a.startsWith('--') && !(perfilAt >= 0 && i === perfilAt + 1))
const [inputPath, outDirArg] = positional
const usage = () => {
  console.error('Usage: node scripts/migration/prepare.mjs <export.json> [outDir]\n       node scripts/migration/prepare.mjs <export.json> --check-only [--perfil <perfil.json>]')
  process.exit(2)
}
if (!inputPath) usage()
if (perfilAt >= 0 && (!checkOnly || !perfilPath || perfilPath.startsWith('--'))) usage()
if (checkOnly && outDirArg) { console.error('--check-only não grava arquivos de migração: não informe uma pasta de saída.'); process.exit(2) }
const outDir = resolve(outDirArg || 'migration-output')

// ---- never write hashes/personal data where Git or Hosting could pick them up ----
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const inside = (p, dir) => { const r = relative(dir, p); return r === '' || (!r.startsWith('..') && !isAbsolute(r)) }
const gitIgnored = p => { try { execFileSync('git', ['check-ignore', '-q', p], { cwd: repo, stdio: 'ignore' }); return true } catch { return false } }
const hasGit = (() => { try { execFileSync('git', ['rev-parse'], { cwd: repo, stdio: 'ignore' }); return true } catch { return false } })()
const published = p => ['dist', 'public', 'src'].some(d => inside(p, join(repo, d)))
if (checkOnly && perfilPath) {
  const pp = resolve(perfilPath)
  if (published(pp)) { console.error(`Recusado: ${perfilPath} fica dentro de dist/, public/ ou src/.`); process.exit(1) }
  if (pp === resolve(inputPath)) { console.error('Recusado: o perfil não pode sobrescrever o backup.'); process.exit(1) }
  if (existsSync(pp)) { console.error(`Recusado: ${perfilPath} já existe. O perfil nunca sobrescreve um arquivo: escolha outro nome ou apague-o você mesma.`); process.exit(1) }
}
if (!checkOnly && inside(outDir, repo)) {
  if (published(outDir)) {
    console.error(`Recusado: ${outDir} fica dentro de dist/, public/ ou src/, que vão para o site publicado.`); process.exit(1)
  }
  if (hasGit && !gitIgnored(join(outDir, 'auth-import.json'))) {
    console.error(`Recusado: ${outDir} está dentro do repositório e NÃO é ignorado pelo Git. Use migration-output/ (já ignorada) ou uma pasta fora do projeto.`); process.exit(1)
  }
}
if (inside(resolve(inputPath), repo) && hasGit && !gitIgnored(resolve(inputPath)) && !inside(resolve(inputPath), join(repo, 'tests/fixtures'))) {
  console.warn(`\n⚠️  ATENÇÃO: o export ${inputPath} está dentro do repositório e não é ignorado pelo Git. Mova-o para fora do projeto para não versioná-lo por engano.\n`)
}

const raw = JSON.parse(readFileSync(inputPath, 'utf8'))
// Accept either a full-database export or an export of /talkscape_v1 itself.
const node = raw.talkscape_v1 ?? raw
if (node.users || node.content || node.private) {
  console.error('This export already looks migrated (has users/content/private). Aborting.')
  process.exit(1)
}

const asList = v => (Array.isArray(v) ? v : Object.values(v || {})).filter(r => r && r.id != null)
const lists = Object.fromEntries(RECORD_LISTS.map(l => [l, asList(node[l])]))
const ids = [...lists.students, ...lists.courseStudents].map(r => String(r.id))

// Every problem has a TYPE (for the anonymous --check-only summary) and a
// message with names (only for report.md, which stays on the teacher's computer).
const KINDS = {
  'id-duplicado': 'id repetido entre alunas (seriam duas contas com o mesmo UID)',
  'id-invalido': 'id inválido para o Firebase Auth',
  'sem-login': 'aluna sem email e sem usuário (não há como entrar)',
  'usuario-com-arroba': 'usuário com "@"',
  'usuario-longo': 'usuário longo demais para virar login',
  'email-invalido': 'email inválido',
  'sem-senha': 'aluna sem senha salva',
  'senha-desconhecida': 'senha em formato que o app antigo não gravava',
  'login-repetido': 'mesmo email ou usuário em duas alunas',
  'tarefa-sem-id': 'tarefa marcada como feita sem id válido',
}
const report = { problems: [], notes: [] }
const kinds = {}, unknownWhy = {}
const problem = (kind, msg) => { report.problems.push(msg); kinds[kind] = (kinds[kind] || 0) + 1 }
// Problems that would leave someone unable to sign in or break the import: block.
const blockers = []
const blocker = (kind, msg) => { blockers.push(msg); problem(kind, msg) }
const note = (msg) => report.notes.push(msg)

// ---- duplicate ids ----
const seenIds = new Map()
for (const [list, recs] of Object.entries(lists)) for (const r of recs) {
  const id = String(r.id)
  if (seenIds.has(id)) blocker('id-duplicado', `Id duplicado \`${id}\` em ${seenIds.get(id)} e ${list}: seriam duas contas com o mesmo UID.`)
  else seenIds.set(id, list)
  if (id.length > 128 || /[.#$[\]/]/.test(id)) blocker('id-invalido', `Id inválido para Firebase Auth: \`${id}\` (${list}).`)
}

// ---- Firebase Auth accounts (uid = existing id, passwords preserved) ----
const sha256b64 = s => createHash('sha256').update(s, 'utf8').digest('base64')

// The old app (utils.checkPassword at 258ac60) accepted two stored formats:
//  - 64 lowercase hex chars = SHA-256(UTF-8 of the trimmed password) → same bytes, re-encoded as base64;
//  - anything else = legacy plain text, compared after trim → hashed here the same way.
// Firebase then checks SHA256(password typed) against these bytes (--hash-algo=SHA256 --rounds=1).
// Only the formats classifyStoredPassword() calls 'hex' or 'plain' get here.
function legacyToFirebaseHash(stored) {
  if (/^[0-9a-f]{64}$/.test(String(stored))) return { kind: 'hex', passwordHash: Buffer.from(String(stored), 'hex').toString('base64') }
  return { kind: 'plain', passwordHash: sha256b64(String(stored).trim()) }
}
const prof = Object.fromEntries(Object.entries(SECTIONS).map(([s, fields]) => [s, Object.fromEntries(fields.map(f => [f, 0]))]))
const users = []
const byEmail = new Map()
let plaintext = 0, hashed = 0, withoutPassword = 0
const usernameButHasEmail = []
const shortPlain = []

for (const [list, recs] of Object.entries(lists)) for (const r of recs) {
  const id = String(r.id)
  const email = String(r.email || '').trim().toLowerCase()
  const hasUsername = list === 'students' && usernameProblem(r.username) !== 'empty'
  const authEmail = email || (hasUsername ? usernameToEmail(r.username) : '')
  prof.alunas[list === 'students' ? 'particulares' : 'curso']++
  if (r.active === false) prof.alunas.inativas++
  if (hasUsername && email) prof.alunas.usuarioEEmail++
  else if (hasUsername) prof.alunas.soUsuario++
  else if (email) prof.alunas.soEmail++
  else prof.alunas.semLogin++
  if (hasUsername && /[^a-z0-9._-]/.test(canonicalUsername(r.username))) prof.alunas.usuarioNaoAscii++
  if (!authEmail) { problem('sem-login', `${r.name || id} (${list}, id \`${id}\`) não tem email nem usuário: não há como entrar. Adicione um email antes de migrar.`); continue }
  if (!email && authEmail) {
    const u = String(r.username).trim()
    const why = usernameProblem(u)
    if (why === 'at-sign') blocker('usuario-com-arroba', `${r.name || id}: o usuário \`${u}\` contém "@", e o login novo trataria isso como email. Dê um email a ela ou troque o usuário antes de migrar.`)
    if (why === 'too-long') blocker('usuario-longo', `${r.name || id}: o usuário \`${u}\` é longo demais para virar login. Troque o usuário antes de migrar.`)
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) blocker('email-invalido', `${r.name || id} (${list}): o email \`${email}\` não é válido, e o Firebase recusaria a conta. Corrija o email antes de migrar.`)
  if (email && hasUsername) usernameButHasEmail.push(`${r.name || id} — entrará com **${email}** (não mais com o usuário \`${r.username}\`)`)

  // Same precedence the old login used: a changed password (pwd_<id>) wins.
  const fromPwd = !!node[`pwd_${id}`]
  const stored = node[`pwd_${id}`] || r.password
  const fmt = classifyStoredPassword(stored, { source: fromPwd ? 'pwd' : 'password' })
  if (fromPwd) prof.senhas.trocadas++
  const user = { localId: id, email: authEmail, emailVerified: false, displayName: r.name ? String(r.name).slice(0, 256) : undefined }
  if (fmt.kind === 'unknown') {
    prof.senhas.desconhecidas++
    unknownWhy[fmt.why] = (unknownWhy[fmt.why] || 0) + 1
    blocker('senha-desconhecida', `${r.name || id} (${list}): a senha salva${fromPwd ? ' (pwd_)' : ''} está num formato que o app antigo não gravava (${fmt.why}). Não dá para saber com certeza o que ela digitava. Confira esse cadastro (ou apague a senha para ela usar "Esqueci minha senha") antes de migrar.`)
  } else if (fmt.kind === 'missing') {
    withoutPassword++
    prof.senhas.semSenha++
    problem('sem-senha', `${r.name || id} (${list}) não tem senha salva: ${email ? 'precisará usar "Esqueci minha senha".' : 'sem email, precisará que a professora recrie a conta.'}`)
  } else {
    const h = legacyToFirebaseHash(stored)
    user.passwordHash = h.passwordHash
    if (h.kind === 'hex') { hashed++; prof.senhas.hex++ }
    else { plaintext++; prof.senhas.textoPuro++; if (String(stored).trim().length < 6) { shortPlain.push(r.name || id); prof.senhas.textoPuroCurta++ } }
  }
  users.push(user)
  const k = authEmail
  byEmail.set(k, [...(byEmail.get(k) || []), `${r.name || id} (${list}, id \`${id}\`)`])
}
const conflicts = [...byEmail.entries()].filter(([, who]) => who.length > 1)
for (const [email, who] of conflicts) problem('login-repetido', `Email/usuário repetido \`${email}\`: ${who.join(' e ')}. Firebase Auth exige um login por conta — mantenha só um cadastro ou mude o email de um deles.`)

// ---- new database tree ----
const tree = { students: {}, courseStudents: {}, users: {}, private: {}, content: {} }
for (const [list, recs] of Object.entries(lists)) for (const r of recs) {
  tree[list][String(r.id)] = { ...cleanRecord(r), id: String(r.id) }
}
const dropped = [], teacherOnly = [], placed = { users: 0, private: 0, content: 0 }
// Homework: the old app kept the teacher's statement and the learner's "done"
// tick in the same list (hw_<id>), which the learner could rewrite. Now the
// statements stay in hw_<id> (teacher-only writes) and the ticks move to
// hwd_<id> = { [homeworkId]: true } (the only part the learner writes).
const entries = []
let hwDoneMoved = 0
const validKey = k => typeof k === 'string' && k !== '' && !/[.#$[\]/]/.test(k)
for (const [key, val] of Object.entries(node)) {
  if (!key.startsWith('hw_') || !val || typeof val !== 'object') { entries.push([key, val]); continue }
  const wasArray = Array.isArray(val)
  const done = {}
  const clean = Object.entries(val).map(([i, item]) => {
    if (!item || typeof item !== 'object') return [i, item]
    const { done: d, ...rest } = item
    prof.tarefas.itens++
    if (d === true) {
      prof.tarefas.feitas++
      if (validKey(String(rest.id ?? ''))) { done[String(rest.id)] = true; hwDoneMoved++ }
      else problem('tarefa-sem-id', `Tarefa de casa marcada como feita sem id válido em \`${key}\` (item ${i}): a marcação não será migrada; a aluna marca de novo.`)
    }
    return [i, rest]
  })
  entries.push([key, wasArray ? clean.map(([, v]) => v) : Object.fromEntries(clean)])
  if (Object.keys(done).length) entries.push(['hwd_' + key.slice(3), { ...(node['hwd_' + key.slice(3)] || {}), ...done }])
}
for (const [key, val] of entries) {
  if (RECORD_LISTS.includes(key)) continue
  if (isDroppedKey(key)) { dropped.push(key.startsWith('pwd_') ? 'pwd_*' : key); continue }
  const path = pathForKey(key, ids)
  const parts = path.split('/')
  if (parts.length === 1) {
    // Teacher-only top-level key; strip any password fields from pending sign-ups.
    tree[key] = key === 'cadastros_pendentes' ? asList(val).map(cleanRecord) : val
    teacherOnly.push(key)
    continue
  }
  let cur = tree
  for (const p of parts.slice(0, -1)) cur = (cur[p] ??= {})
  cur[parts.at(-1)] = val
  placed[parts[0]]++
}

// ---- --check-only: anonymous summary (+ counts-only profile), nothing else ----
const blocked = conflicts.length > 0 || blockers.length > 0
if (checkOnly) {
  // Sizes per key FAMILY (the app's own prefixes), measured on the backup as it is.
  const fam = {}
  let other = 0
  for (const [key, val] of Object.entries(node)) {
    if (RECORD_LISTS.includes(key) || isDroppedKey(key)) continue
    const f = TOP_LEVEL.includes(key) ? key : key.includes('_') ? key.slice(0, key.indexOf('_')) : null
    if (!f || !FAMILIES.includes(f) || (TOP_LEVEL.includes(f) && f !== key)) { other++; continue }
    const items = val && typeof val === 'object' ? Object.keys(val).length : 0
    ;(fam[f] ??= { items: [], bytes: [] }).items.push(items)
    fam[f].bytes.push(Buffer.byteLength(JSON.stringify(val ?? null), 'utf8'))
  }
  const perfil = validateProfile({
    formato: PROFILE_FORMAT, ...prof,
    chaves: Object.fromEntries(Object.entries(fam).map(([f, v]) => [f, sizeStats(v.items, v.bytes)])),
    outrasChaves: other,
  })
  const a = perfil.alunas, sn = perfil.senhas
  const lines = [
    `# Verificação local do backup (--check-only)`,
    ``,
    `Nenhum arquivo de migração foi gravado. O backup foi só lido.`,
    ``,
    `- Alunas: ${a.particulares} particulares, ${a.curso} de curso; ${a.inativas} inativas.`,
    `- Login: ${a.soEmail} só email, ${a.usuarioEEmail} email e usuário, ${a.soUsuario} só usuário (${a.usuarioNaoAscii} com acento ou símbolo), ${a.semLogin} sem login.`,
    `- Senhas: ${sn.hex} hash SHA-256 do app, ${sn.textoPuro} texto puro (${sn.textoPuroCurta} com menos de 6 caracteres), ${sn.semSenha} sem senha, ${sn.desconhecidas} em formato desconhecido; ${sn.trocadas} trocadas pela aluna (pwd_).`,
    `- Tarefas de casa: ${perfil.tarefas.itens} (${perfil.tarefas.feitas} marcadas como feitas).`,
    `- Chaves de dados: ${Object.values(perfil.chaves).reduce((n, v) => n + v.chaves, 0)} em ${Object.keys(perfil.chaves).length} tipos conhecidos; ${perfil.outrasChaves} de outros tipos (vão só para a professora).`,
    ``,
    `## Problemas (${report.problems.length})`,
    ...(Object.keys(kinds).length ? Object.entries(kinds).map(([k, n]) => `- ${n} × ${KINDS[k]}`) : ['- Nenhum.']),
    ...Object.entries(unknownWhy).map(([w, n]) => `  - formato desconhecido: ${n} × ${w}`),
    ``,
    blocked ? '**BLOQUEADO:** a migração real pararia com estes dados. Para ver QUEM tem cada problema, rode o prepare normal (sem --check-only) e leia o report.md no seu computador.'
      : 'Resultado: a migração real NÃO seria bloqueada por estes dados.',
  ]
  if (perfilPath) {
    try { writeFileSync(perfilPath, JSON.stringify(perfil, null, 1) + '\n', { flag: 'wx' }) } // exclusive: never overwrites
    catch (e) { console.error(`Recusado: não foi possível criar ${perfilPath} (${e.code === 'EEXIST' ? 'o arquivo já existe' : e.code || e.message}).`); process.exit(1) }
    lines.push('', `Perfil (contagens numéricas e o identificador de formato "${PROFILE_FORMAT}") gravado em ${perfilPath}.`)
  }
  console.log(lines.join('\n'))
  process.exit(blocked ? 1 : 0)
}

// ---- write ----
mkdirSync(outDir, { recursive: true })
// Canaries: throwaway accounts that go through the SAME conversion as the real
// ones, one per case the old app allowed. Import them alone first and check
// each one signs in before importing real learners. Delete them afterwards.
const hexOf = p => createHash('sha256').update(p.trim(), 'utf8').digest('hex') // what the old app stored
const rnd = () => randomBytes(6).toString('base64url')
const canaryCases = [
  { what: 'hash SHA-256 do app antigo', typed: `Canario-${rnd()}`, store: p => hexOf(p) },
  { what: 'senha antiga em texto puro, com espaços em volta', typed: `Canario ${rnd()}`, store: p => `  ${p}  ` },
  { what: 'senha curta (5 caracteres), que o app antigo aceitava', typed: rnd().slice(0, 5), store: p => hexOf(p) },
  { what: 'acentos, ç e espaço no meio', typed: `Ção ñé ${rnd()}`, store: p => hexOf(p) },
]
const canaries = canaryCases.map((c, i) => {
  const email = usernameToEmail(`migration-canary-${i + 1}`)
  return { auth: { localId: `migration-canary-${i + 1}`, email, emailVerified: false, passwordHash: legacyToFirebaseHash(c.store(c.typed)).passwordHash }, login: { email, password: c.typed, what: c.what } }
})
if (!blocked) {
  writeFileSync(join(outDir, 'canary.json'), JSON.stringify({ users: canaries.map(c => c.auth) }, null, 1))
  writeFileSync(join(outDir, 'canary-logins.json'), JSON.stringify(canaries.map(c => c.login), null, 1))
  writeFileSync(join(outDir, 'auth-import.json'), JSON.stringify({ users }, null, 1))
  writeFileSync(join(outDir, 'talkscape_v1.json'), JSON.stringify(tree))
}
const uniq = a => [...new Set(a)]
note(`Contas para o Firebase Auth: ${users.length} (hash SHA-256 existente: ${hashed}; senha antiga em texto puro, agora com hash: ${plaintext}; sem senha: ${withoutPassword}).`)
if (shortPlain.length) note(`Senhas em texto puro com menos de 6 caracteres: ${shortPlain.join(', ')} (o canário de senha curta mostra se elas entram).`)
note(`Perfis: ${Object.keys(tree.students).length} alunas particulares, ${Object.keys(tree.courseStudents).length} alunas de curso (campos de senha removidos).`)
note(`Chaves movidas: ${placed.users} para users/ (visíveis à aluna), ${placed.private} para private/ (só professora), ${placed.content} para content/.`)
note(`Tarefas de casa: ${hwDoneMoved} marcações de \"feita\" movidas para hwd_ (os enunciados ficam em hw_, só a professora altera).`)
note(`Chaves só da professora no topo: ${uniq(teacherOnly).join(', ') || '—'}.`)
note(`Chaves descartadas (senhas agora no Firebase Auth; idioma agora é por dispositivo): ${uniq(dropped).join(', ') || '—'}.`)

const md = `# Relatório de migração — TalkScape

${blocked ? '> **BLOQUEADO:** há logins repetidos, ids repetidos ou logins inválidos (veja "Precisa de atenção"). Corrija os dados e rode de novo. Nenhum arquivo de importação foi gerado.\n' : ''}
## Resumo
${report.notes.map(n => `- ${n}`).join('\n')}

## Precisa de atenção (${report.problems.length})
${report.problems.map(p => `- ${p}`).join('\n') || '- Nada.'}

## Alunas que passam a entrar com o email (${usernameButHasEmail.length})
Antes podiam usar o usuário; agora o login delas é o email cadastrado. Avise-as.
${usernameButHasEmail.map(p => `- ${p}`).join('\n') || '- Nenhuma.'}
`
writeFileSync(join(outDir, 'report.md'), md)
console.log(md)
console.log(blocked ? `\nNada para importar foi gerado. Relatório: ${join(outDir, 'report.md')}` : `\nArquivos em ${outDir}\nCanários: ${canaries.length} contas descartáveis em canary.json; teste com\n  node scripts/migration/verify-login.mjs --file "${join(outDir, 'canary-logins.json')}"`)
process.exit(blocked ? 1 : 0)
