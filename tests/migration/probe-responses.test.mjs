// The rules probe must not take "any status other than 200" as proof that
// access was denied. Only HTTP 401 + "Permission denied" proves a denial; any
// other answer (server, authentication, configuration, invalid path, network)
// is an ERROR and fails the check, whatever was expected.
// Offline: a fake local server plays both Firebase Auth and the database.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { classifyResponse } from '../../scripts/migration/probe-classify.mjs'

test('classifyResponse: only 200 is "permitido" and only 401 + Permission denied is "negado"', () => {
  assert.equal(classifyResponse(200, '').kind, 'permitido')
  // what the emulator answers to a refused read, write and .validate (checked on the emulator)
  assert.equal(classifyResponse(401, 'Permission denied').kind, 'negado')
  assert.equal(classifyResponse(401, ' permission denied ').kind, 'negado')
  const errors = [
    [401, 'Auth token is expired', /autenticação/], [401, 'Could not parse auth token.', /autenticação/], [401, '', /autenticação/],
    [401, '<html>Unauthorized</html>', /autenticação/], [403, 'Forbidden', /autenticação/],
    [400, 'Invalid path: Invalid token in path', /caminho ou dado inválido/], [400, "Invalid data; couldn't parse JSON object, array, or value.", /caminho ou dado inválido/],
    [404, 'Firebase error. Please ensure that you spelled the name of your Firebase correctly', /configuração/], [423, 'The database has been disabled', /configuração/],
    [429, 'Too many requests', /limite/], [500, 'Internal server error', /servidor/], [503, '', /servidor/],
    [0, 'ECONNREFUSED', /rede/], [302, 'Found', /inesperada/], [201, '', /inesperada/],
  ]
  for (const [status, error, why] of errors) {
    const c = classifyResponse(status, error)
    assert.equal(c.kind, 'erro', `${status} ${error}`); assert.match(c.why, why, `${status} ${error}`)
  }
})

// ---- the probe against a fake server ----
const ME = 'me1', OTHER = 'other1', NS = 'talkscapensaio-default-rtdb'
const jwt = claims => ['{"alg":"none"}', JSON.stringify(claims), ''].map(p => Buffer.from(p).toString('base64url')).join('.')
// What the CORRECT rules answer for an active learner (safe mode): these are allowed, all else denied.
const ALLOWED = {
  'GET /talkscape_v1/students/me1': { id: ME, name: 'Fictícia', active: true },
  'GET /talkscape_v1/users/me1': { [`hw_${ME}`]: [{ id: 'h1', en: 'x', pt: 'x', cat: 'grammar' }], [`lv_${ME}`]: 'A1' },
  'GET /talkscape_v1/content': {},
  'GET /roles/me1': null,
  'PUT /talkscape_v1/users/me1/hwd_me1': null,
}
const denied = (res) => { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end('{ "error" : "Permission denied" } ') }

async function runProbe(scenario) {
  const requests = []
  const server = createServer((req, res) => {
    const u = new URL(req.url, 'http://x')
    if (u.pathname.endsWith('accounts:signInWithPassword')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ idToken: jwt({ aud: 'talkscapensaio' }), localId: ME }))
    }
    const key = `${req.method} ${u.pathname.replace(/\.json$/, '')}`
    requests.push(key)
    const answer = scenario(key, req, res)
    if (answer !== undefined) return
    if (key in ALLOWED) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(ALLOWED[key])) }
    denied(res)
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  const port = server.address().port
  const child = spawn('node', ['scripts/migration/probe-rules.mjs', 'aluna@example.com', 'x', OTHER], {
    env: { ...process.env, FIREBASE_API_KEY: 'chave-de-teste', DATABASE_URL: `http://127.0.0.1:${port}?ns=${NS}`, FIREBASE_AUTH_EMULATOR_HOST: `127.0.0.1:${port}` },
  })
  let stdout = '', stderr = ''
  child.stdout.on('data', d => (stdout += d)); child.stderr.on('data', d => (stderr += d))
  const code = await new Promise(r => child.on('close', r))
  server.close()
  return { code, stdout, stderr, requests, lines: stdout.split('\n') }
}
// Answer `status`/`body` to every request the correct rules would DENY.
const onDenied = (status, body) => (key, req, res) => {
  if (key in ALLOWED) return undefined
  res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(body); return true
}
const deniedChecks = r => r.lines.filter(l => /esperado: negado\)$/.test(l))

test('fake server answering like the correct rules: every check passes (the harness itself is sound)', async () => {
  const r = await runProbe(() => undefined)
  assert.equal(r.code, 0, r.stdout + r.stderr)
  assert.match(r.stdout, /tudo como esperado/)
  assert.ok(deniedChecks(r).length >= 20 && deniedChecks(r).every(l => l.startsWith('OK') && /HTTP 401 negado/.test(l)))
})

for (const [what, status, body, why] of [
  ['erro do servidor (500)', 500, '{"error":"Internal server error"}', /ERRO: erro do servidor/],
  ['caminho inválido (400)', 400, '{ "error" : "Invalid path: Invalid token in path" }', /ERRO: caminho ou dado inválido/],
  ['token expirado (401 sem Permission denied)', 401, '{"error":"Auth token is expired"}', /ERRO: erro de autenticação \(Auth token is expired\)/],
  ['401 sem corpo JSON (proxy, página de login)', 401, '<html>Unauthorized</html>', /ERRO: erro de autenticação/],
  ['banco inexistente (404)', 404, '{"error":"Firebase error. Please ensure that you spelled the name of your Firebase correctly"}', /ERRO: erro de configuração/],
  ['limite de requisições (429)', 429, '{"error":"Too many requests"}', /ERRO: limite de requisições/],
]) {
  test(`a denial is NOT proven by ${what}: every such check fails, marked ERRO`, async () => {
    const r = await runProbe(onDenied(status, body))
    assert.equal(r.code, 1)
    const checks = deniedChecks(r)
    assert.ok(checks.length >= 20, r.stdout)
    for (const l of checks) { assert.ok(l.startsWith('FALHOU'), l); assert.match(l, why) }
    assert.match(r.stdout, /com ERRO: rede, autenticação, configuração, caminho ou servidor — não provam nada/)
  })
}

test('a network failure (connection dropped) is an ERROR, never a denial', async () => {
  const r = await runProbe((key, req, res) => { if (key in ALLOWED) return undefined; req.socket.destroy(); return true })
  assert.equal(r.code, 1)
  for (const l of deniedChecks(r)) { assert.ok(l.startsWith('FALHOU'), l); assert.match(l, /ERRO: erro de rede/) }
})

test('an allowed action answered with an error is not "allowed" either', async () => {
  const r = await runProbe((key, req, res) => {
    if (key !== 'PUT /talkscape_v1/users/me1/hwd_me1') return undefined
    res.writeHead(500); res.end('{"error":"boom"}'); return true
  })
  assert.equal(r.code, 1)
  assert.ok(r.lines.some(l => /^FALHOU .*regravar o próprio progresso.*ERRO: erro do servidor.*esperado: permitido/.test(l)), r.stdout)
})

test('if her own data cannot be read, no write is attempted at all (nothing could be put back)', async () => {
  const r = await runProbe((key, req, res) => {
    if (key !== 'GET /talkscape_v1/users/me1') return undefined
    res.writeHead(503); res.end('{"error":"Service unavailable"}'); return true
  })
  assert.equal(r.code, 1)
  assert.match(r.stdout, /Gravações NÃO testadas/)
  assert.deepEqual(r.requests.filter(k => k.startsWith('PUT')), [], 'no PUT sent')
})

test('a session the database does not recognise (everything "denied", even her own profile) proves nothing: the probe stops', async () => {
  const r = await runProbe((key, req, res) => { denied(res); return true })
  assert.equal(r.code, 1)
  assert.match(r.stderr, /Não encontrei o perfil/)
  assert.ok(!/OK /.test(r.stdout), 'no check reported as passed')
  assert.deepEqual(r.requests.filter(k => k.startsWith('PUT')), [])
})

test('an error while finding her profile stops the probe before any check', async () => {
  const r = await runProbe((key, req, res) => { if (key !== 'GET /talkscape_v1/students/me1') return undefined; res.writeHead(500); res.end('{"error":"x"}'); return true })
  assert.equal(r.code, 1); assert.match(r.stderr, /Não consegui ler o perfil desta aluna: erro do servidor/)
  assert.deepEqual(r.requests.filter(k => k.startsWith('PUT')), [])
})
