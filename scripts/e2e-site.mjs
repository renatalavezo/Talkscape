// End-to-end test of the REAL app (landing → teacher → assignment → preview /
// student login), with Firebase replaced by an in-memory double that has
// network latency (scripts/fake-firebase). Complements e2e:journey, which only
// exercises the player in the lab page.
//
//   npm run e2e:site        (Playwright + Chromium; locally: npx playwright install chromium)
import assert from 'node:assert/strict'
import { execSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createServer } from 'vite'

async function loadPlaywright() {
  try { return await import('playwright') } catch { /* global install */ }
  const root = execSync('npm root -g').toString().trim()
  return import(pathToFileURL(join(root, 'playwright', 'index.mjs')).href)
}
const { chromium } = await loadPlaywright()
const SHOTS = process.env.E2E_SHOTS || tmpdir()
const root = fileURLToPath(new URL('..', import.meta.url))
const server = await createServer({
  root, logLevel: 'error', server: { port: 5193, strictPort: false },
  resolve: { alias: {
    'firebase/app': join(root, 'scripts/fake-firebase/app.js'),
    'firebase/database': join(root, 'scripts/fake-firebase/database.js'),
  } },
})
await server.listen()
const BASE = server.resolvedUrls.local[0]
const results = []
const pass = (n, d = '') => results.push(`✓ ${n}${d ? ` — ${d}` : ''}`)

const PRIV = '1700000000101', COURSE = '1700000000202'
const SEED = { lang: 'pt',
  students: [{ id: PRIV, name: 'Bia Teste', username: 'bia', password: '123' }],
  courseStudents: [{ id: COURSE, name: 'Caio Curso', email: 'caio@x.com', password: '123', active: true }] }
const LATENCY = 300   // ms per get/set/echo, like the real database

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
const errors = []
page.on('pageerror', e => errors.push(e.message))
await page.addInitScript(([seed, l]) => { window.__seed = seed; window.__fbLatency = l }, [SEED, LATENCY])
const fb = () => page.evaluate(() => window.__fakeDb())
const settle = () => page.waitForTimeout(800 + LATENCY * 4)

async function home() { await page.goto(BASE); await page.waitForSelector('text=acesso restrito') }
async function asTeacher() {
  await home()
  await page.getByText('acesso restrito').click(); await page.getByText('Entrar como professora').click()
  await page.locator('input[type=password]').fill('teacher123'); await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'Curso' }).waitFor()
}
async function login(user) {
  await home()
  await page.getByText('Já sou aluna').first().click()
  await page.getByPlaceholder('seu@email.com').fill(user); await page.locator('input[type=password]').fill('123'); await page.keyboard.press('Enter')
  await page.getByText('Pular tour').click({ timeout: 2500 }).catch(() => {})
  await page.getByRole('button', { name: /^Jornada$/ }).first().click()
}
const playerLevel = () => page.locator('[data-testid=journey-v2]').getAttribute('data-level', { timeout: 5000 })
// What activity 1, step 3 looks like: A1 = match with glossary; B1 = inference questions.
async function step3() {
  await page.click('[data-testid=open-core-w1-a1]')
  await page.click('[data-testid=step-next]'); await page.click('[data-testid=step-next]')
  const st = page.locator('[data-testid=step]')
  const out = { mode: await st.getAttribute('data-mode'), text: await st.innerText() }
  await page.getByRole('button', { name: /Semana 1/ }).first().click()
  return out
}
async function setPrivateLevel(lvl) {
  await page.getByText('Bia Teste').first().click()
  await page.getByRole('button', { name: 'Nível' }).click()
  await page.getByRole('button', { name: lvl, exact: true }).click()
}

try {
  await home(); await page.evaluate(() => localStorage.clear())

  // 1. Private student: assign pilot, then change level shortly after (the race that lost B1)
  await asTeacher()
  await page.getByText('Bia Teste').first().click()
  await page.getByRole('button', { name: 'Jornada' }).click()
  await page.getByRole('button', { name: /piloto/ }).click()
  await page.waitForTimeout(800 + LATENCY * 1.5)            // previous save's echo still in flight
  await setPrivateLevel('B1')
  await settle()
  let d = await fb()
  assert.equal(d[`jrn_${PRIV}`], 'core2', 'pilot assigned')
  assert.equal(d[`lv_${PRIV}`], 'B1', 'B1 survives a snapshot arriving before its save')
  pass('Professora: atribuir piloto e logo depois escolher B1', `banco: jrn_=core2, lv_=B1 (com ${LATENCY} ms de latência)`)

  await page.getByRole('button', { name: 'Jornada' }).click()
  assert.match(await page.locator('[data-testid=teacher-applied]').innerText(), /B1/)
  await page.getByRole('button', { name: 'Ver como aluno' }).click()
  await page.getByRole('button', { name: /^Jornada$/ }).first().click()
  assert.equal(await playerLevel(), 'B1')
  const b1 = await step3()
  assert.equal(b1.mode, 'choice'); assert.match(b1.text, /Leia nas entrelinhas/)
  pass('Pré-visualização da aluna particular em B1', 'player em B1; atividade 1 passo 3 = perguntas de inferência')

  await login('bia')
  assert.equal(await playerLevel(), 'B1')
  pass('Login real da aluna particular em B1', 'player em B1')

  // 2. Same student back to A1: content must differ
  await asTeacher()
  await setPrivateLevel('A1'); await settle()
  assert.equal((await fb())[`lv_${PRIV}`], 'A1')
  await login('bia')
  assert.equal(await playerLevel(), 'A1')
  const a1 = await step3()
  assert.equal(a1.mode, 'match'); assert.match(a1.text, /Glossário/)
  assert.notEqual(a1.text, b1.text)
  await page.screenshot({ path: join(SHOTS, 'site-private-A1.png'), fullPage: true })
  pass('Mesma aluna em A1', 'player em A1; passo 3 = relacionar com glossário (diferente do B1)')

  // 3. Course student: CEFR B1 + pilot
  await asTeacher()
  await page.getByRole('button', { name: 'Curso' }).click()
  const card = page.locator('div', { hasText: 'Caio Curso' }).filter({ has: page.getByRole('button', { name: /Jornadas/ }) }).last()
  await card.getByRole('button', { name: /Jornadas/ }).click()
  const sel = page.locator('select').filter({ hasText: 'Adicionar jornada' })
  const opt = (await sel.locator('option').allInnerTexts()).find(o => o.includes('piloto'))
  await sel.selectOption({ label: opt })
  await sel.locator('xpath=..').getByRole('button').click()
  await page.waitForTimeout(800 + LATENCY * 1.5)
  await page.getByRole('button', { name: 'B1', exact: true }).click()
  await settle()
  const cs = (await fb()).courseStudents.find(s => s.id === COURSE)
  assert.deepEqual([cs.cefr, cs.level, cs.jids], ['B1', 'intermediate', ['core2']])
  pass('Professora: aluno do curso com piloto e CEFR B1', 'banco: cefr=B1, level=intermediate, jids=[core2]')
  await card.getByRole('button', { name: /^Ver$/ }).click()
  assert.equal(await playerLevel(), 'B1')
  await login('caio@x.com')
  assert.equal(await playerLevel(), 'B1')
  pass('Aluno do curso em B1', 'pré-visualização e login real abrem o player em B1')

  // 4. Legacy journeys untouched
  await asTeacher()
  await page.getByText('Bia Teste').first().click()
  await page.getByRole('button', { name: 'Jornada' }).click()
  await page.getByRole('button', { name: /Inglês Essencial$/ }).click(); await settle()
  assert.equal((await fb())[`jrn_${PRIV}`], 'core')
  await login('bia')
  assert.equal(await page.locator('[data-testid=journey-v2]').count(), 0, 'legacy journey does not use the v2 player')
  await page.getByText('Assista: Presente simples explicado de forma simples').first().waitFor()
  pass('Jornada antiga (Core)', 'continua com a tela antiga, sem o player novo')

  assert.deepEqual(errors, [], 'no page errors')
} finally {
  await browser.close()
  await server.close()
}
console.log(results.join('\n'))
console.log(`e2e-site: ${results.length} checks passed`)
