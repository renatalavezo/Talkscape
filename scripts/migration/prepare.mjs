#!/usr/bin/env node
// One-off migration of TalkScape to Firebase Authentication + per-owner data.
// Offline: reads a Realtime Database JSON export, writes files. It never
// connects to Firebase. See docs/SECURITY.md for the full cutover procedure.
//
//   node scripts/migration/prepare.mjs <export.json> [outDir] [--allow-conflicts]
//
// Outputs (outDir, default ./migration-output — git-ignored, contains password
// hashes and personal data: keep it private and delete it after the cutover):
//   canary.json          → import FIRST; then verify-login.mjs proves the hash settings work
//   auth-import.json     → firebase auth:import auth-import.json --hash-algo=SHA256 --rounds=1
//   talkscape_v1.json    → Realtime Database console: import at /talkscape_v1
//   report.md            → what was migrated and what needs attention
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { join, resolve } from 'node:path'
import { RECORD_LISTS, pathForKey, isDroppedKey, cleanRecord } from '../../src/data/paths.js'
import { usernameToEmail } from '../../src/auth/loginId.js'

const args = process.argv.slice(2)
const allowConflicts = args.includes('--allow-conflicts')
const [inputPath, outDirArg] = args.filter(a => !a.startsWith('--'))
if (!inputPath) {
  console.error('Usage: node scripts/migration/prepare.mjs <export.json> [outDir] [--allow-conflicts]')
  process.exit(2)
}
const outDir = resolve(outDirArg || 'migration-output')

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

const report = { problems: [], notes: [] }
const problem = (msg) => report.problems.push(msg)
const note = (msg) => report.notes.push(msg)

// ---- duplicate ids ----
const seenIds = new Map()
for (const [list, recs] of Object.entries(lists)) for (const r of recs) {
  const id = String(r.id)
  if (seenIds.has(id)) problem(`Id duplicado \`${id}\` em ${seenIds.get(id)} e ${list}.`)
  else seenIds.set(id, list)
  if (id.length > 128 || /[.#$[\]/]/.test(id)) problem(`Id inválido para Firebase Auth: \`${id}\` (${list}).`)
}

// ---- Firebase Auth accounts (uid = existing id, passwords preserved) ----
const sha256b64 = s => createHash('sha256').update(s, 'utf8').digest('base64')
const users = []
const byEmail = new Map()
let plaintext = 0, hashed = 0, withoutPassword = 0
const usernameButHasEmail = []

for (const [list, recs] of Object.entries(lists)) for (const r of recs) {
  const id = String(r.id)
  const email = String(r.email || '').trim().toLowerCase()
  const authEmail = email || (list === 'students' && r.username ? usernameToEmail(r.username) : '')
  if (!authEmail) { problem(`${r.name || id} (${list}, id \`${id}\`) não tem email nem usuário: não há como entrar. Adicione um email antes de migrar.`); continue }
  if (email && r.username) usernameButHasEmail.push(`${r.name || id} — entrará com **${email}** (não mais com o usuário \`${r.username}\`)`)

  // Same precedence the old login used: a changed password (pwd_<id>) wins.
  const stored = node[`pwd_${id}`] || r.password
  const user = { localId: id, email: authEmail, emailVerified: false, displayName: r.name || undefined }
  if (!stored) {
    withoutPassword++
    problem(`${r.name || id} (${list}) não tem senha salva: ${email ? 'precisará usar "Esqueci minha senha".' : 'sem email, precisará que a professora recrie a conta.'}`)
  } else if (/^[0-9a-f]{64}$/.test(String(stored))) {
    user.passwordHash = Buffer.from(String(stored), 'hex').toString('base64'); hashed++
  } else {
    // Legacy plain-text password: hash it exactly as the old login compared it (trimmed).
    user.passwordHash = sha256b64(String(stored).trim()); plaintext++
  }
  users.push(user)
  const k = authEmail
  byEmail.set(k, [...(byEmail.get(k) || []), `${r.name || id} (${list}, id \`${id}\`)`])
}
const conflicts = [...byEmail.entries()].filter(([, who]) => who.length > 1)
for (const [email, who] of conflicts) problem(`Email/usuário repetido \`${email}\`: ${who.join(' e ')}. Firebase Auth exige um login por conta — mantenha só um cadastro ou mude o email de um deles.`)

// ---- new database tree ----
const tree = { students: {}, courseStudents: {}, users: {}, private: {}, content: {} }
for (const [list, recs] of Object.entries(lists)) for (const r of recs) {
  tree[list][String(r.id)] = { ...cleanRecord(r), id: String(r.id) }
}
const dropped = [], teacherOnly = [], placed = { users: 0, private: 0, content: 0 }
for (const [key, val] of Object.entries(node)) {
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

// ---- write ----
const blocked = conflicts.length && !allowConflicts
mkdirSync(outDir, { recursive: true })
// Canary: a throwaway account hashed exactly like the real ones (SHA-256 of
// the trimmed password). Import it alone first and check it can sign in
// before importing real learners. Delete it afterwards.
const canaryPassword = randomBytes(9).toString('base64url')
const canaryEmail = usernameToEmail('migration-canary')
if (!blocked) {
  writeFileSync(join(outDir, 'canary.json'), JSON.stringify({ users: [{ localId: 'migration-canary', email: canaryEmail, emailVerified: false, passwordHash: sha256b64(canaryPassword) }] }, null, 1))
  writeFileSync(join(outDir, 'auth-import.json'), JSON.stringify({ users }, null, 1))
  writeFileSync(join(outDir, 'talkscape_v1.json'), JSON.stringify(tree))
}
const uniq = a => [...new Set(a)]
note(`Contas para o Firebase Auth: ${users.length} (hash SHA-256 existente: ${hashed}; senha antiga em texto puro, agora com hash: ${plaintext}; sem senha: ${withoutPassword}).`)
note(`Perfis: ${Object.keys(tree.students).length} alunas particulares, ${Object.keys(tree.courseStudents).length} alunas de curso (campos de senha removidos).`)
note(`Chaves movidas: ${placed.users} para users/ (visíveis à aluna), ${placed.private} para private/ (só professora), ${placed.content} para content/.`)
note(`Chaves só da professora no topo: ${uniq(teacherOnly).join(', ') || '—'}.`)
note(`Chaves descartadas (senhas agora no Firebase Auth; idioma agora é por dispositivo): ${uniq(dropped).join(', ') || '—'}.`)

const md = `# Relatório de migração — TalkScape

${blocked ? '> **BLOQUEADO:** há logins repetidos. Corrija os dados (ou rode com `--allow-conflicts` sabendo que o Firebase vai recusar as contas repetidas) e rode de novo. Nenhum arquivo de importação foi gerado.\n' : ''}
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
console.log(blocked ? `\nNada para importar foi gerado. Relatório: ${join(outDir, 'report.md')}` : `\nArquivos em ${outDir}\n\nConta-canário: ${canaryEmail}\nSenha-canário: ${canaryPassword}\n(veja docs/SECURITY.md, passo "canário")`)
process.exit(blocked ? 1 : 0)
