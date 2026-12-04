// End-to-end check of the real app against the Firebase emulators.
// Needs: emulators running (auth+database), Playwright, and an emulator build
// served on E2E_URL (default http://localhost:4174):
//   VITE_USE_EMULATORS=true npx vite build --outDir /tmp/ts-emu && npx vite preview --outDir /tmp/ts-emu --port 4174
//   node tests/emulator/app.e2e.cjs
const { chromium } = require('playwright')
const assert = require('node:assert/strict')

const URL = process.env.E2E_URL || 'http://localhost:4174/'
const results = []
const check = async (name, fn) => {
  try { await fn(); results.push(['ok', name]) } catch (e) { results.push(['FAIL', name, e.message.split('\n')[0]]) }
}

;(async () => {
  const { seed, ACCOUNTS, dbAdmin } = await import('./seed.mjs')
  await seed()
  const A = ACCOUNTS.ana.uid
  const browser = await chromium.launch()
  const fresh = async (opts = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, serviceWorkers: 'block', ...opts })
    const page = await ctx.newPage()
    // Must never reach production Firebase from this test.
    // (match the HOST: emulator URLs contain 'identitytoolkit.googleapis.com' in their path)
    await page.route(/^https?:\/\/[^/]*(firebaseio\.com|firebasedatabase\.app|googleapis\.com)\//, r => r.abort())
    page.on('pageerror', e => results.push(['FAIL', 'page error', String(e)]))
    return { ctx, page }
  }
  const studentLogin = async (page, id, pass) => {
    await page.goto(URL)
    await page.getByRole('button', { name: 'Já sou aluna' }).first().click()
    await page.getByLabel('Email ou usuário').fill(id)
    await page.getByLabel('Senha').fill(pass)
    await page.getByRole('button', { name: 'Entrar', exact: true }).click()
  }
  // First sign-in shows the existing onboarding tour; close it like a learner would.
  const skipTour = async page => {
    const skip = page.getByRole('button', { name: 'Pular tour' })
    if (await skip.isVisible({ timeout: 3000 }).catch(() => false)) await skip.click()
  }
  const body = page => page.evaluate(() => document.body.innerText)
  // Names the step in the failure message.
  const step = async (label, p) => { try { return await p } catch (e) { throw new Error(`[${label}] ${e.message.split('\n')[0]}`) } }

  await check('learner signs in with migrated email + password and sees her area', async () => {
    const { ctx, page } = await fresh()
    await studentLogin(page, ACCOUNTS.ana.email, ACCOUNTS.ana.password)
    await page.getByText('Olá, Ana').waitFor({ timeout: 15000 })
    await skipTour(page)
    // progress saves to her own path
    await page.getByRole('button', { name: 'Jornada', exact: true }).first().click()
    await page.getByText('Semana 1').first().waitFor()
    const before = await dbAdmin('GET', `talkscape_v1/users/${A}/jsd_${A}`)
    const firstUnchecked = page.locator('main button[style*="border: 2px solid"]').nth(1)
    await firstUnchecked.click()
    await page.waitForTimeout(1500)
    const after = await dbAdmin('GET', `talkscape_v1/users/${A}/jsd_${A}`)
    assert.notDeepEqual(after, before, 'journey progress was not saved')
    // teacher-edited activity (content/acts_core_w1_ge1) is now what the learner gets
    await page.getByRole('button', { name: /^Atividades · 80%/ }).first().click()
    await page.getByRole('button', { name: /Começar atividades/ }).click()
    await page.getByText('Edited question from the teacher').first().waitFor({ timeout: 10000 })
    await ctx.close()
  })

  await check('teacher-only data never reaches the learner browser', async () => {
    const { ctx, page } = await fresh()
    const seen = []
    page.on('websocket', ws => ws.on('framereceived', f => seen.push(String(f.payload))))
    await studentLogin(page, ACCOUNTS.ana.email, ACCOUNTS.ana.password)
    await page.getByText('Olá, Ana').waitFor({ timeout: 15000 })
    await page.waitForTimeout(800)
    const all = seen.join('\n')
    assert.ok(all.includes('Ana Teste'), 'sanity: own profile received')
    for (const secret of ['private teacher note', 'Caio Pendente', 'Dora Curso', '"payments"', 'pay_1', 'caio@example.com', 'dora@example.com', 'bia@alunos', '1700000000001']) assert.ok(!all.includes(secret), `received ${secret}`)
    await ctx.close()
  })

  await check('username-only learner signs in with her username (legacy plain-text password)', async () => {
    const { ctx, page } = await fresh()
    await studentLogin(page, 'bia', ACCOUNTS.bia.password)
    await page.getByText('Olá, Bia').waitFor({ timeout: 15000 })
    await ctx.close()
  })

  await check('wrong password shows a clear error', async () => {
    const { ctx, page } = await fresh()
    await studentLogin(page, ACCOUNTS.ana.email, 'errada123')
    await page.getByText('Email/usuário ou senha incorretos.').waitFor({ timeout: 10000 })
    await ctx.close()
  })

  await check('registered-but-inactive learner cannot enter', async () => {
    const { ctx, page } = await fresh()
    await studentLogin(page, ACCOUNTS.caio.email, ACCOUNTS.caio.password)
    await page.getByText('Seu acesso ainda não foi liberado').waitFor({ timeout: 10000 })
    await ctx.close()
  })

  await check('course learner enters the course area and sees teacher-edited journey week', async () => {
    const { ctx, page } = await fresh()
    await studentLogin(page, ACCOUNTS.dora.email, ACCOUNTS.dora.password)
    await page.getByText('Olá, Dora!').waitFor({ timeout: 15000 })
    await page.getByText('Olá, Inglês! — O Básico').first().click()
    await page.getByText('Tarefa editada').first().waitFor({ timeout: 10000 })
    await ctx.close()
  })

  await check('a learner account cannot open the teacher area', async () => {
    const { ctx, page } = await fresh()
    await page.goto(URL)
    await page.getByRole('button', { name: 'acesso restrito' }).click()
    await page.getByRole('button', { name: 'Entrar como professora' }).click()
    await page.getByLabel('Email').fill(ACCOUNTS.ana.email)
    await page.getByLabel('Senha').fill(ACCOUNTS.ana.password)
    await page.getByRole('button', { name: 'Entrar', exact: true }).click()
    await page.getByText('Esta conta não tem acesso de professora.').waitFor({ timeout: 10000 })
    await ctx.close()
  })

  await check('teacher signs in, sees learners, creates a learner account', async () => {
    const { ctx, page } = await fresh()
    await page.goto(URL)
    await page.getByRole('button', { name: 'acesso restrito' }).click()
    await page.getByRole('button', { name: 'Entrar como professora' }).click()
    await page.getByLabel('Email').fill(ACCOUNTS.teacher.email)
    await page.getByLabel('Senha').fill(ACCOUNTS.teacher.password)
    await page.getByRole('button', { name: 'Entrar', exact: true }).click()
    await page.getByText('Ana Teste').first().waitFor({ timeout: 15000 })
    await page.getByRole('button', { name: 'Novo aluno' }).first().click()
    await page.getByPlaceholder('Nome do aluno').fill('Eli Nova')
    await page.getByPlaceholder('Usuário (login)').fill('eli.nova')
    await page.getByPlaceholder('Senha do aluno').fill('senhaEli1')
    await page.getByRole('button', { name: 'Adicionar' }).first().click()
    await page.waitForTimeout(2500)
    const students = await dbAdmin('GET', 'talkscape_v1/students')
    const eli = Object.values(students).find(s => s.name === 'Eli Nova')
    assert.ok(eli, 'teacher-created student not saved')
    assert.ok(!('password' in eli), 'password stored in database')
    assert.ok(students[A], 'existing student lost when teacher saved')
    await ctx.close()
    // ...and Eli can sign in with the username
    const s2 = await fresh()
    await studentLogin(s2.page, 'eli.nova', 'senhaEli1')
    await s2.page.getByText('Olá, Eli').waitFor({ timeout: 15000 })
    await s2.ctx.close()
  })

  await check('public registration creates an inactive profile, no access', async () => {
    const { ctx, page } = await fresh()
    await page.goto(URL)
    await page.getByRole('button', { name: 'Quero me inscrever →' }).click()
    await page.getByPlaceholder('Seu nome completo').fill('Fábio Visitante')
    await page.getByPlaceholder('seuemail@email.com').fill('fabio@example.com')
    await page.getByPlaceholder('••••••••').fill('senhaFabio1')
    await page.getByRole('button', { name: 'Criar conta →' }).click()
    await page.getByText('Cadastro recebido!').waitFor({ timeout: 15000 })
    const cs = await dbAdmin('GET', 'talkscape_v1/courseStudents')
    const f = Object.values(cs).find(s => s.email === 'fabio@example.com')
    assert.ok(f && f.active === false, 'profile missing or active')
    await ctx.close()
    const s2 = await fresh()
    await studentLogin(s2.page, 'fabio@example.com', 'senhaFabio1')
    await s2.page.getByText('Seu acesso ainda não foi liberado').waitFor({ timeout: 10000 })
    await s2.ctx.close()
  })

  await check('public registration refuses a username address (@alunos...) before creating anything', async () => {
    const { ctx, page } = await fresh()
    await page.goto(URL)
    await page.getByRole('button', { name: 'Quero me inscrever →' }).click()
    await page.getByPlaceholder('Seu nome completo').fill('Intrusa')
    await page.getByPlaceholder('seuemail@email.com').fill('novata@alunos.talkscape-by-renata.firebaseapp.com')
    await page.getByPlaceholder('••••••••').fill('senhaIntrusa1')
    await page.getByRole('button', { name: 'Criar conta →' }).click()
    await page.getByText('Esse email não parece válido.').waitFor({ timeout: 10000 })
    const r = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'novata@alunos.talkscape-by-renata.firebaseapp.com', password: 'senhaIntrusa1' }),
    }).then(r => r.json())
    assert.ok(!r.localId, 'an Auth account was created anyway')
    await ctx.close()
  })

  await check('learner ticks homework (Lição) as done and back; statements stay untouched', async () => {
    const { ctx, page } = await fresh()
    await studentLogin(page, ACCOUNTS.ana.email, ACCOUNTS.ana.password)
    await page.getByText('Olá, Ana').waitFor({ timeout: 15000 })
    await skipTour(page)
    await step('aba Lição', page.getByRole('button', { name: 'Lição', exact: true }).first().click({ timeout: 10000 }))
    await step('marcar tarefa', page.getByText('Write a postcard').first().click({ timeout: 10000 }))
    await page.waitForTimeout(1500)
    const done = await dbAdmin('GET', `talkscape_v1/users/${A}/hwd_${A}`)
    assert.equal(done?.h1, true, 'homework not saved as done')
    const hw = await dbAdmin('GET', `talkscape_v1/users/${A}/hw_${A}`)
    assert.equal(hw[0].en, 'Write a postcard', 'statement changed'); assert.ok(!('done' in hw[0]), 'tick written into the statement')
    await page.reload()
    await page.getByRole('button', { name: 'Já sou aluna' }).first().click() // session kept: straight in
    await step('área da aluna após recarregar', page.getByText('Olá, Ana').waitFor({ timeout: 15000 }))
    await skipTour(page)
    await step('aba Lição após recarregar', page.getByRole('button', { name: 'Lição', exact: true }).first().click({ timeout: 10000 }))
    await step('desmarcar após recarregar', page.getByText('Write a postcard').first().click({ timeout: 10000 }))
    await page.waitForTimeout(1500)
    assert.equal((await dbAdmin('GET', `talkscape_v1/users/${A}/hwd_${A}`))?.h1, false, 'untick not saved')
    await ctx.close()
  })

  await check('course question round trip: learner asks, teacher answers, learner sees the answer', async () => {
    const D = ACCOUNTS.dora.uid
    const q = 'Qual a diferença entre since e for? ' + Date.now()
    const s1 = await fresh()
    await studentLogin(s1.page, ACCOUNTS.dora.email, ACCOUNTS.dora.password)
    await step('aluna entrou', s1.page.getByText('Olá, Dora!').waitFor({ timeout: 15000 }))
    await s1.page.getByRole('button', { name: /Dúvidas/ }).first().click()
    await s1.page.getByPlaceholder(/Qual sua dúvida/).fill(q)
    await s1.page.getByRole('button', { name: /Enviar dúvida/ }).click()
    await step('confirmação de envio', s1.page.getByText('Dúvida enviada!').waitFor({ timeout: 10000 }))
    await s1.page.waitForTimeout(1500)
    const cq = await dbAdmin('GET', `talkscape_v1/users/${D}/cq_${D}`)
    assert.ok(JSON.stringify(cq).includes(q), 'question not saved')
    const t = await fresh()
    await t.page.goto(URL)
    await t.page.getByRole('button', { name: 'acesso restrito' }).click()
    await t.page.getByRole('button', { name: 'Entrar como professora' }).click()
    await t.page.getByLabel('Email').fill(ACCOUNTS.teacher.email)
    await t.page.getByLabel('Senha').fill(ACCOUNTS.teacher.password)
    await t.page.getByRole('button', { name: 'Entrar', exact: true }).click()
    await step('professora entrou', t.page.getByText('Ana Teste').first().waitFor({ timeout: 15000 }))
    await t.page.getByRole('button', { name: /^Curso/ }).first().click()
    // Dora's card (other tests may add course learners before her in the list)
    const doraCard = t.page.locator('div')
      .filter({ has: t.page.getByText('Dora Curso', { exact: true }) })
      .filter({ has: t.page.getByRole('button', { name: 'Dúvidas', exact: true }) }).last()
    await doraCard.getByRole('button', { name: 'Dúvidas', exact: true }).click()
    await step('professora vê a dúvida', t.page.getByText(q).waitFor({ timeout: 10000 }))
    const box = t.page.getByPlaceholder('Escreva sua resposta...').last()
    await box.fill('Since = ponto de partida; for = duração.')
    await t.page.getByRole('button', { name: 'Responder' }).last().click()
    await t.page.waitForTimeout(1500)
    const after = await dbAdmin('GET', `talkscape_v1/users/${D}/cq_${D}`)
    assert.ok(Object.values(after).some(x => x.text === q && x.answer), 'answer not saved')
    await t.ctx.close()
    await step('aluna vê a resposta em tempo real', s1.page.getByText('Since = ponto de partida; for = duração.').first().waitFor({ timeout: 10000 }))
    await s1.ctx.close()
  })

  await check('teacher panel still works if a malformed profile exists in the database', async () => {
    await dbAdmin('PUT', 'talkscape_v1/students/evil1', { id: 'evil1', name: { evil: 1 }, email: 'x1@example.com', active: false })
    const { ctx, page } = await fresh()
    await page.goto(URL)
    await page.getByRole('button', { name: 'acesso restrito' }).click()
    await page.getByRole('button', { name: 'Entrar como professora' }).click()
    await page.getByLabel('Email').fill(ACCOUNTS.teacher.email)
    await page.getByLabel('Senha').fill(ACCOUNTS.teacher.password)
    await page.getByRole('button', { name: 'Entrar', exact: true }).click()
    await page.getByText('Ana Teste').first().waitFor({ timeout: 15000 })
    await dbAdmin('DELETE', 'talkscape_v1/students/evil1')
    await ctx.close()
  })

  await check('session persists on the device; logout really signs out', async () => {
    const { ctx, page } = await fresh()
    await studentLogin(page, ACCOUNTS.ana.email, ACCOUNTS.ana.password)
    await page.getByText('Olá, Ana').waitFor({ timeout: 15000 })
    await skipTour(page)
    await page.reload()
    await page.getByRole('button', { name: 'Já sou aluna' }).first().click()
    await page.getByText('Olá, Ana').waitFor({ timeout: 15000 }) // no form: straight in
    await page.getByTitle('Sair').click()
    await page.getByRole('button', { name: 'Sair' }).last().click()
    await page.getByRole('button', { name: 'Já sou aluna' }).first().click()
    await page.getByLabel('Email ou usuário').waitFor({ timeout: 10000 })
    await ctx.close()
  })

  await browser.close()
  for (const r of results) console.log(r.join(' — '))
  const failed = results.filter(r => r[0] !== 'ok').length
  console.log(`\n${results.length - failed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
})()
