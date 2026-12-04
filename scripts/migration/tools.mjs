#!/usr/bin/env node
// Small helpers for the migration and the rehearsal, so the procedure needs
// no inline `node -e "…"` (whose quoting differs between Bash and PowerShell).
// Offline: reads and writes local files only.
//
//   node scripts/migration/tools.mjs count   <export-or-backup.json>
//        → how many learners of each kind (to check a backup opens and is complete)
//   node scripts/migration/tools.mjs same    <a.json> <b.json>
//        → "IGUAIS" / "DIFERENTES" (key order ignored); exit 1 when different
//   node scripts/migration/tools.mjs partial <auth-import.json> <out.json> <n>
//        → REHEARSAL ONLY: the first n accounts, to simulate an interrupted import
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve, relative, join, dirname, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'

const [cmd, a, b, c] = process.argv.slice(2)
const load = f => JSON.parse(readFileSync(f, 'utf8'))
const usage = () => { console.error('Usage: tools.mjs count <file> | same <a> <b> | partial <auth-import.json> <out.json> <n>'); process.exit(2) }
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const refusePublished = f => {
  const r = relative(repo, resolve(f))
  if (!r.startsWith('..') && !isAbsolute(r) && /^(dist|public|src)([\\/]|$)/.test(r)) { console.error(`Recusado: ${f} fica dentro de dist/, public/ ou src/.`); process.exit(1) }
}
const canon = v => Array.isArray(v) ? v.map(canon)
  : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canon(v[k])])) : v

if (cmd === 'count' && a) {
  const d = load(a), n = d?.talkscape_v1 ?? d ?? {}
  const size = v => (Array.isArray(v) ? v.filter(Boolean).length : Object.keys(v || {}).length)
  console.log(`${size(n.students)} alunas particulares, ${size(n.courseStudents)} alunas de curso${n.users ? ` (formato NOVO: ${size(n.users)} pastas users/)` : ' (formato antigo)'}${d?.roles ? `, papéis: ${Object.keys(d.roles).length}` : ''}`)
} else if (cmd === 'same' && a && b) {
  const same = JSON.stringify(canon(load(a))) === JSON.stringify(canon(load(b)))
  console.log(same ? 'IGUAIS' : 'DIFERENTES'); process.exit(same ? 0 : 1)
} else if (cmd === 'partial' && a && b && Number(c) > 0) {
  refusePublished(b)
  const d = load(a); d.users = d.users.slice(0, Number(c))
  writeFileSync(b, JSON.stringify(d, null, 1)); console.log(`${d.users.length} contas em ${b}`)
} else usage()
