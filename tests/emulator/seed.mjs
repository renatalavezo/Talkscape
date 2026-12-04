// Seeds the Firebase Emulator Suite with the migrated FAKE fixture
// (tests/fixtures/legacy-export.json → scripts/migration/prepare.mjs).
// Never points at production: every URL below is 127.0.0.1.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const PROJECT = 'talkscape-by-renata'
export const NS = 'talkscape-by-renata-default-rtdb'
export const AUTH = 'http://127.0.0.1:9099'
export const DB = 'http://127.0.0.1:9000'

// Fixture accounts and their (fake) passwords.
export const ACCOUNTS = {
  ana:     { uid: 'st_1700000000000_ab12', email: 'ana@example.com', password: 'senhaAna1' },          // active individual
  bia:     { uid: '1700000000001', email: 'bia@alunos.talkscape-by-renata.firebaseapp.com', login: 'bia', password: 'legacyBia' }, // username-only
  caio:    { uid: 'st_1700000000002_cd34', email: 'caio@example.com', password: 'senhaCaio1' },        // inactive
  dora:    { uid: 'cs_1700000000003', email: 'dora@example.com', password: 'senhaNovaDora1' },        // active course
  teacher: { uid: 'teacher-renata', email: 'teacher@example.com', password: 'professora1' },
}

const admin = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }

export async function dbAdmin(method, path, body) {
  const r = await fetch(`${DB}/${path}.json?ns=${NS}`, { method, headers: admin, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!r.ok) throw new Error(`admin ${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json()
}

export async function seed() {
  const out = mkdtempSync(join(tmpdir(), 'ts-mig-'))
  execFileSync('node', ['scripts/migration/prepare.mjs', 'tests/fixtures/legacy-export.json', out], { stdio: 'ignore' })
  const tree = JSON.parse(readFileSync(join(out, 'talkscape_v1.json'), 'utf8'))

  await fetch(`${AUTH}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' })
  await dbAdmin('PUT', '', { talkscape_v1: tree, roles: { [ACCOUNTS.teacher.uid]: 'teacher' } })

  // The Auth emulator can't verify imported SHA-256 hashes (it ignores the
  // algorithm), so accounts are created with raw passwords here. The real
  // hash import is verified in production with the canary account.
  const users = Object.values(ACCOUNTS).map(a => ({ localId: a.uid, email: a.email, rawPassword: a.password }))
  const r = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:batchCreate`, { method: 'POST', headers: admin, body: JSON.stringify({ users }) })
  const body = await r.json()
  if (!r.ok || body.error?.length) throw new Error('auth seed failed: ' + JSON.stringify(body))
  return tree
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await seed()
  console.log('Emulators seeded with the fake fixture.')
}
