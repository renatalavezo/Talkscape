// OPTIONAL extra coverage: a symbolic link already sitting where a migration script
// will write. Runs only where an ordinary user may create links (Linux, macOS, and
// Windows with Developer Mode or admin rights). Where the system refuses to create
// one (EPERM, EACCES, ENOTSUP, ENOSYS), these tests are SKIPPED with that reason;
// any other error fails.
//
// Nothing here is needed for the mandatory coverage. migration.test.mjs covers
// "never overwrite" on every system without links: an existing destination, a file
// that appears after the check (simulate-race.cjs), and the exclusive-creation flag 'wx'.
// This file is the only migration test allowed to use links (checked there).
//
// Why links matter: existsSync() follows a link, so a DANGLING link looks like
// "nothing there" to the scripts' pre-check. Only the exclusive creation ('wx',
// O_CREAT|O_EXCL) refuses it, and it must not follow the link into its target,
// for example a file inside public/, which Hosting would publish.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, symlinkSync, lstatSync, existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const ROOT = resolve('.')
const FIXTURE = resolve('tests/fixtures/legacy-export.json')
const tmp = () => mkdtempSync(join(tmpdir(), 'ts-mig-link-'))
const runIn = (cwd, script, ...args) => spawnSync('node', [join(ROOT, 'scripts/migration', script), ...args], { encoding: 'utf8', cwd })
const unique = what => `ts-mig-test-${what}-${process.pid}-${Date.now()}`
const link = (target, path) => symlinkSync(target, path, 'file') // 'file': needed on Windows for a dangling target

// Can this system create a link without special rights? Decided once, by trying.
const NO_LINKS = new Set(['EPERM', 'EACCES', 'ENOTSUP', 'ENOSYS'])
const skip = (() => {
  const d = tmp()
  try { link(join(d, 'alvo'), join(d, 'link')); return false }
  catch (e) { if (NO_LINKS.has(e.code)) return `este sistema não permite criar links simbólicos sem privilégio especial (${e.code})`; throw e }
  finally { rmSync(d, { recursive: true, force: true }) }
})()

test('synthetic export: a dangling link at any of the three outputs is refused and never followed', { skip }, () => {
  const d = tmp(), out = join(d, 'f.json')
  const all = [out, join(d, 'f.logins.json'), join(d, 'f.todas.logins.json')]
  const inPublic = resolve('public', `${unique('link-alvo')}.json`)
  try {
    for (const [i, at] of all.entries()) {
      for (const f of all) rmSync(f, { force: true })
      // the last round points the link into public/: the worst place it could lead
      const target = i === all.length - 1 ? inPublic : join(d, `alvo-${i}.json`)
      link(target, at)
      const r = runIn(d, 'synthetic-export.mjs', out)
      assert.equal(r.status, 1, `${at}: ${r.stderr}`); assert.match(r.stderr, /o arquivo já existe.*Nada foi gravado/)
      assert.ok(!existsSync(target), `${at}: the link was followed into ${target}`)
      assert.ok(lstatSync(at).isSymbolicLink(), `${at}: the link itself was replaced`)
      for (const f of all.filter(f => f !== at)) assert.ok(!existsSync(f), `${at}: ${f} was left behind`)
    }
  } finally { rmSync(inPublic, { force: true }) }
})

test('synthetic export: a link to an existing file is refused, and that file is unchanged', { skip }, () => {
  const d = tmp(), out = join(d, 'f.json'), target = join(d, 'existente.json')
  writeFileSync(target, 'ANTES'); link(target, out)
  const r = runIn(d, 'synthetic-export.mjs', out)
  assert.equal(r.status, 1, r.stderr); assert.match(r.stderr, /já existe/)
  assert.equal(readFileSync(target, 'utf8'), 'ANTES')
})

test('prepare --check-only --perfil: a link at the destination is refused and never followed', { skip }, () => {
  const d = tmp(), inPublic = resolve('public', `${unique('link-perfil')}.json`)
  try {
    for (const target of [join(d, 'alvo.json'), inPublic]) {
      const p = join(d, `${unique('perfil')}.json`)
      link(target, p)
      const r = runIn(d, 'prepare.mjs', FIXTURE, '--check-only', '--perfil', p)
      assert.equal(r.status, 1, r.stderr); assert.match(r.stderr, /o arquivo já existe/)
      assert.ok(!existsSync(target), `the link was followed into ${target}`)
    }
    // a link to an existing file: refused, the file is unchanged
    const existing = join(d, 'existente.json'), p = join(d, 'perfil-link.json')
    writeFileSync(existing, 'ANTES'); link(existing, p)
    const r = runIn(d, 'prepare.mjs', FIXTURE, '--check-only', '--perfil', p)
    assert.equal(r.status, 1, r.stderr); assert.match(r.stderr, /já existe/)
    assert.equal(readFileSync(existing, 'utf8'), 'ANTES')
  } finally { rmSync(inPublic, { force: true }) }
})
