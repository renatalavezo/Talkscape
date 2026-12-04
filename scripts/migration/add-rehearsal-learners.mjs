#!/usr/bin/env node
// REHEARSAL ONLY. Adds test learners, stored exactly as the old app stored
// them (SHA-256 hex of the trimmed password, or legacy plain text), to a COPY
// of a production export, so the rehearsal can sign in with known passwords
// without creating anything in production. Offline; never connects anywhere.
//
//   node scripts/migration/add-rehearsal-learners.mjs <export.json> <copy-out.json>
//
// Writes <copy-out.json> plus <copy-out>.logins.json (for verify-login --file).
// Both contain personal data from the export: keep them outside the repository.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { resolve, dirname, relative, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { usernameToEmail } from '../../src/auth/loginId.js'

const [input, output] = process.argv.slice(2)
if (!input || !output) { console.error('Usage: add-rehearsal-learners.mjs <export.json> <copy-out.json>'); process.exit(2) }
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const out = resolve(output)
const rel = relative(repo, out)
if (!rel.startsWith('..') && !isAbsolute(rel)) {
  let ignored = false
  try { execFileSync('git', ['check-ignore', '-q', out], { cwd: repo, stdio: 'ignore' }); ignored = true } catch {}
  if (!ignored || /^(dist|public|src)\//.test(rel)) { console.error(`Recusado: ${out} fica dentro do projeto e não é ignorado pelo Git (ou vai para o site). Grave fora do projeto.`); process.exit(1) }
}
if (resolve(input) === out) { console.error('Recusado: grave numa cópia, não no próprio export.'); process.exit(1) }

const raw = JSON.parse(readFileSync(input, 'utf8'))
const node = raw.talkscape_v1 ?? raw
const asArray = v => (Array.isArray(v) ? v : Object.values(v || {}))
const hex = p => createHash('sha256').update(p.trim(), 'utf8').digest('hex') // utils.hashPassword(p.trim()) @258ac60
const rnd = n => randomBytes(8).toString('base64url').slice(0, n)
const stamp = Date.now()

const people = [
  { list: 'students', id: `st_${stamp}_ens1`, name: 'Ensaio Canário (senha curta)', username: 'canario.teste', password: rnd(5), store: hex },
  { list: 'students', id: `st_${stamp}_ens2`, name: 'Ensaio João (usuário com acento)', username: 'joão.teste', password: `Ção ${rnd(6)}`, store: hex },
  { list: 'students', id: `st_${stamp}_ens3`, name: 'Ensaio Legado (texto puro)', username: 'legado.teste', password: `legado${rnd(4)}`, store: p => `  ${p}  ` },
  { list: 'students', id: `st_${stamp}_ens4`, name: 'Ensaio Email', email: `ensaio.email.${stamp}@example.com`, username: 'ensaio.email', password: `Email ${rnd(6)}`, store: hex },
  { list: 'courseStudents', id: `cs_${stamp}_ens5`, name: 'Ensaio Curso', email: `ensaio.curso.${stamp}@example.com`, password: `Curso${rnd(6)}`, store: hex, course: true },
]
const taken = new Set([...asArray(node.students), ...asArray(node.courseStudents)].flatMap(r => [String(r.username || '').toLowerCase(), String(r.email || '').toLowerCase()]))
for (const p of people) if (taken.has(p.username) || taken.has(p.email)) { console.error(`Recusado: ${p.username || p.email} já existe no export.`); process.exit(1) }

for (const p of people) {
  const rec = { id: p.id, name: p.name, password: p.store(p.password), avatar: 'Lily', active: true, createdAt: '2026-12-04' }
  if (p.username) rec.username = p.username
  rec.email = p.email || null
  if (p.course) Object.assign(rec, { jid: 'core', jids: ['core'], level: 'beginner' })
  node[p.list] = [...asArray(node[p.list]), rec]
}
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, JSON.stringify(raw))
const logins = people.map(p => ({ email: p.email || usernameToEmail(p.username), password: p.password, what: `${p.name} — entra com "${p.email || p.username}"`, typed: p.email || p.username }))
writeFileSync(out.replace(/\.json$/, '') + '.logins.json', JSON.stringify(logins, null, 1))
console.log(`Cópia com ${people.length} alunas de ensaio: ${out}`)
console.log(`Logins (para verify-login --file e para testar no app): ${out.replace(/\.json$/, '')}.logins.json`)
for (const l of logins) console.log(`  ${l.typed.padEnd(42)} senha: ${l.password}`)
