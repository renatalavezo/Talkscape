#!/usr/bin/env node
// Makes the account import safe to run again after an interruption.
// Offline: compares what is ALREADY in Firebase Authentication (an export made
// with `firebase auth:export`) with what the migration wants to import, and
// writes only the accounts that are still missing.
//
//   node scripts/migration/auth-plan.mjs <auth-export.json> <auth-import.json> [to-import.json]
//
// Why: Firebase's bulk import does not reliably reject an email that already
// belongs to another account (the Admin SDK documents that uniqueness checks
// are skipped), and re-importing an existing uid could overwrite a password
// the learner changed since. So we never "just run it again": we diff first.
//
// Exit 0 = no conflicts (to-import.json written; "complete" if it is empty).
// Exit 1 = conflicts: nothing written. Fix them first (see the messages).
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, relative, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'

const [existingPath, planPath, outArg] = process.argv.slice(2)
if (!existingPath || !planPath) { console.error('Usage: auth-plan.mjs <auth-export.json> <auth-import.json> [to-import.json]'); process.exit(2) }
const out = resolve(outArg || join(dirname(planPath), 'to-import.json'))
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const inside = (p, dir) => { const r = relative(dir, p); return r === '' || (!r.startsWith('..') && !isAbsolute(r)) }
if (['dist', 'public', 'src'].some(d => inside(out, join(repo, d)))) {
  console.error(`Recusado: ${out} fica dentro de dist/, public/ ou src/, que vão para o site publicado.`); process.exit(1)
}

const usersOf = p => (JSON.parse(readFileSync(p, 'utf8')).users || [])
const existing = usersOf(existingPath)
const plan = usersOf(planPath)
const norm = e => String(e || '').trim().toLowerCase()

const byUid = new Map(existing.map(u => [u.localId, u]))
const byEmail = new Map()
for (const u of existing) if (u.email) byEmail.set(norm(u.email), [...(byEmail.get(norm(u.email)) || []), u.localId])

const conflicts = [], done = [], todo = []
// The plan itself must not contain the same uid or email twice.
for (const [field, label] of [['localId', 'uid'], ['email', 'email']]) {
  const seen = new Map()
  for (const u of plan) { const k = field === 'email' ? norm(u.email) : u.localId; seen.set(k, (seen.get(k) || 0) + 1) }
  for (const [k, n] of seen) if (k && n > 1) conflicts.push(`O arquivo de importação tem o ${label} ${k} ${n} vezes. Gere-o de novo com prepare.mjs.`)
}
for (const [email, uids] of byEmail) if (uids.length > 1) conflicts.push(`Já existem ${uids.length} contas com o mesmo email ${email} (uids ${uids.join(', ')}). Apague as que não são da aluna.`)
for (const u of plan) {
  const cur = byUid.get(u.localId)
  const owner = byEmail.get(norm(u.email)) || []
  if (cur && norm(cur.email) === norm(u.email)) done.push(u.localId)
  else if (cur) conflicts.push(`O uid ${u.localId} já existe com OUTRO email (${cur.email || 'sem email'}; esperado ${u.email}).`)
  else if (owner.length) conflicts.push(`O email ${u.email} já pertence a outra conta (uid ${owner.join(', ')}), não à aluna ${u.localId}. Pode ser a conta da professora, um cadastro feito por fora ou uma tentativa de "reservar" o login: confira e apague a conta errada.`)
  else todo.push(u)
}
const planned = new Set(plan.map(u => u.localId))
const extra = existing.filter(u => !planned.has(u.localId))

console.log(`Contas planejadas: ${plan.length}`)
console.log(`  já importadas (mesmo uid e email): ${done.length}`)
console.log(`  faltando importar: ${todo.length}`)
console.log(`Contas no Authentication que não vêm da migração: ${extra.length}${extra.length ? ' → ' + extra.map(u => `${u.email || '(sem email)'} [${u.localId}]`).join('; ') : ''}`)
const canaries = extra.filter(u => String(u.localId).startsWith('migration-canary'))
if (canaries.length) console.log(`  ⚠️  ${canaries.length} canário(s) ainda existem: apague-os em Authentication → Users antes de reabrir.`)
if (conflicts.length) {
  console.log(`\nCONFLITOS (${conflicts.length}) — nada foi gravado:`)
  for (const c of conflicts) console.log(`  - ${c}`)
  process.exit(1)
}
writeFileSync(out, JSON.stringify({ users: todo }, null, 1))
console.log(todo.length ? `\nSem conflitos. Importe SOMENTE ${out}.` : `\nImportação completa: todas as contas já estão no Authentication.`)
