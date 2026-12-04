// Checks the maintenance switch used during recovery (docs/SECURITY.md):
// a browser that already has the app installed (service worker + offline
// cache) must show the maintenance page once Hosting serves maintenance/,
// and get the real app back once the app is deployed again.
// Needs a build of the app in APP_DIR (default dist/) and Playwright:
//   npm run build && node tests/emulator/maintenance.e2e.cjs
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const { chromium } = require('playwright')

const APP_DIR = path.resolve(process.env.APP_DIR || 'dist')
const MAINT_DIR = path.resolve('maintenance')
let root = APP_DIR
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' }
const server = http.createServer((req, res) => {
  let f = path.join(root, decodeURIComponent(req.url.split('?')[0]))
  if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(root, 'index.html') // SPA rewrite, like Hosting
  res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' })
  fs.createReadStream(f).pipe(res)
})

;(async () => {
  await new Promise(r => server.listen(4180, r))
  const URL = 'http://localhost:4180/'
  const browser = await chromium.launch()
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  await page.route(/^https?:\/\/[^/]*(firebaseio\.com|firebasedatabase\.app|googleapis\.com|gstatic\.com|imgur\.com)\//, r => r.abort())
  let ok = true
  const step = (name, cond) => { console.log(`${cond ? 'ok' : 'FAIL'} — ${name}`); ok &&= cond }

  await page.goto(URL)
  await page.evaluate(() => navigator.serviceWorker.ready) // first visit installs it...
  await page.reload()                                       // ...and it controls the next one
  await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 30000 })
  step('app installed its service worker (offline cache active)', true)

  root = MAINT_DIR // == firebase deploy --only hosting --config firebase.maintenance.json
  await page.reload()
  const shown = await page.getByText('Estamos em manutenção').waitFor({ timeout: 30000 }).then(() => true, () => false)
  step('installed app switches to the maintenance page', shown)
  const left = await page.evaluate(async () => ({ regs: (await navigator.serviceWorker.getRegistrations()).length, caches: (await caches.keys()).length }))
  step('old service worker and its offline copy were removed', left.regs === 0 && left.caches === 0)
  await page.goto(URL + 'qualquer/rota')
  step('every URL shows the maintenance page', await page.getByText('Estamos em manutenção').isVisible())

  root = APP_DIR // == firebase deploy --only hosting (app back)
  await page.goto(URL)
  const back = await page.getByRole('button', { name: 'Já sou aluna' }).first().waitFor({ timeout: 30000 }).then(() => true, () => false)
  step('after redeploying the app, the app is back', back)

  await browser.close(); server.close()
  console.log(ok ? '\nmaintenance switch: all good' : '\nmaintenance switch: FAILED')
  process.exit(ok ? 0 : 1)
})()
