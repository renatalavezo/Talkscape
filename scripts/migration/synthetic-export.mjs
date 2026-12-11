#!/usr/bin/env node
// REHEARSAL ONLY. Builds a FICTITIOUS export in the OLD app's format, for the
// rehearsal project. Nothing in it comes from real people.
//
//   node scripts/migration/synthetic-export.mjs <out.json> [--perfil <perfil.json>]
//
// Input: at most ONE file, the profile written by prepare.mjs --check-only
//   --perfil (integer counts plus the fixed format identifier; see
//   profile-schema.mjs). It is checked against a strict schema (fixed field
//   names, integers, that one identifier) before anything is
//   generated, so a backup or any other file is refused. Without --perfil, a
//   small default profile is used. The script reads no other file.
//
// Output (all fictitious; emails @example.com, which delivers to nobody):
//   <out.json>               the export, as {"talkscape_v1": {...}}
//   <out>.logins.json        the rehearsal learners: id, login, password, profile
//                            (active / inactive / course), for verify-login and probe-rules
//   <out>.todas.logins.json  every generated learner's login and password
//
// What it guarantees:
//  - every password format the old app stored (64-hex SHA-256 of the trimmed
//    password, legacy plain text with spaces, a short one, a changed one in
//    pwd_<id>, accents, decomposed Unicode, a username with accents);
//  - valid relations: every per-learner key belongs to a generated learner,
//    hw_ item ids are unique, done ticks point at existing items, payments
//    point at existing learners, journeys and task ids exist in the app;
//  - the profile's counts and approximate sizes (keys per family, items and
//    bytes per key: median and maximum).
import { readFileSync, writeFileSync, statSync, existsSync, unlinkSync } from 'node:fs'
import { resolve, relative, dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash, randomBytes } from 'node:crypto'
import { validateProfile, PROFILE_FORMAT, PER_LEARNER_PREFIXES } from './profile-schema.mjs'
import { JOURNEYS } from '../../src/constants/journeys.js'
import { STUDY_HABITS } from '../../src/constants/habits.js'

const args = process.argv.slice(2)
const pAt = args.indexOf('--perfil')
const perfilPath = pAt >= 0 ? args[pAt + 1] : null
const [outPath, ...extra] = args.filter((a, i) => !a.startsWith('--') && !(pAt >= 0 && i === pAt + 1))
if (!outPath || extra.length || (pAt >= 0 && (!perfilPath || perfilPath.startsWith('--')))) {
  console.error('Usage: node scripts/migration/synthetic-export.mjs <out.json> [--perfil <perfil.json>]'); process.exit(2)
}
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const inside = (p, dir) => { const r = relative(dir, p); return r === '' || (!r.startsWith('..') && !isAbsolute(r)) }
if (['dist', 'public', 'src'].some(d => inside(resolve(outPath), join(repo, d)))) { console.error(`Recusado: ${outPath} fica dentro de dist/, public/ ou src/.`); process.exit(1) }
// Never overwrite anything: the export and both logins files must not exist yet,
// and none of them may be the profile being read.
const stem = outPath.replace(/\.json$/, '')
const targets = [outPath, `${stem}.logins.json`, `${stem}.todas.logins.json`]
if (new Set(targets.map(t => resolve(t))).size !== targets.length) { console.error(`Recusado: o destino ${outPath} faria dois arquivos de saída com o mesmo nome. Use um nome terminado em .json.`); process.exit(1) }
if (perfilPath && targets.some(t => resolve(t) === resolve(perfilPath))) { console.error(`Recusado: um dos arquivos de saída seria o próprio perfil (${perfilPath}).`); process.exit(1) }
const existing = targets.filter(t => existsSync(t))
if (existing.length) { console.error(`Recusado: já existe(m) ${existing.join(', ')}. O gerador nunca sobrescreve arquivos: escolha outro nome ou apague-os você mesma.`); process.exit(1) }

// ---- the profile: the ONLY input ----
const DEFAULT_PROFILE = {
  formato: PROFILE_FORMAT,
  alunas: { particulares: 12, curso: 4, inativas: 2, soUsuario: 5, usuarioEEmail: 3, soEmail: 8, usuarioNaoAscii: 1, semLogin: 0 },
  senhas: { hex: 12, textoPuro: 3, textoPuroCurta: 1, trocadas: 2, semSenha: 1, desconhecidas: 0 },
  tarefas: { itens: 30, feitas: 10 },
  chaves: {}, outrasChaves: 0,
}
let profile = DEFAULT_PROFILE
if (perfilPath) {
  // A profile is a few kilobytes; a backup is much larger. Refuse before parsing.
  if (statSync(perfilPath).size > 64 * 1024) { console.error('Recusado: isso não parece um perfil (arquivo grande demais). Use o perfil.json gerado por prepare.mjs --check-only.'); process.exit(1) }
  try { profile = validateProfile(JSON.parse(readFileSync(perfilPath, 'utf8'))) }
  catch (e) { console.error(`Recusado: isso não é um perfil válido (${e.message}). Use o perfil.json gerado por prepare.mjs --check-only.`); process.exit(1) }
}

// ---- helpers (fictitious values only) ----
const tag = randomBytes(3).toString('hex')
const rnd = n => randomBytes(12).toString('base64url').replace(/[-_]/g, 'x').slice(0, n)
const hexOf = p => createHash('sha256').update(p.trim(), 'utf8').digest('hex') // what the old app stored
const WORDS = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua'.split(' ')
const text = bytes => { let s = ''; let i = 0; while (s.length < Math.max(1, bytes)) s += (s ? ' ' : '') + WORDS[i++ % WORDS.length]; return s.slice(0, Math.max(1, bytes)) }
const pick = (a, i) => a[i % a.length]
const day = i => new Date(Date.UTC(2026, 0, 1) + i * 86400000).toISOString().slice(0, 10)
const journeyIds = JOURNEYS.map(j => j.id)
const taskIds = JOURNEYS.flatMap(j => (j.weeks || []).flatMap(w => (w.tasks || []).map(t => t.id)))
const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1']
const CATS = ['grammar', 'vocab', 'writing', 'reading', 'speaking', 'listening']

// ---- learners ----
const base = 1767225600000 // 2026-01-01, ids look like the old app's
let seq = 0
const newId = list => `${list === 'students' ? 'st' : 'cs'}_${base + (++seq) * 1000}_${rnd(4).toLowerCase()}`
const learners = []
const add = (p) => { const r = { list: 'students', active: true, ...p, id: p.id || newId(p.list || 'students') }; learners.push(r); return r }

// The rehearsal learners: one per case the old app allowed, with known passwords.
const featured = [
  add({ role: 'ativa', name: 'Ensaio Canário (senha curta)', username: 'canario.teste', password: rnd(5), store: hexOf }),
  add({ role: 'ativa', name: 'Ensaio João (usuário com acento)', username: 'joão.teste', password: `Ção ${rnd(6)}`, store: hexOf }),
  add({ role: 'ativa', name: 'Ensaio José (Unicode decomposto)', username: 'josé.nfd', typed: 'josé.nfd', password: `nfd${rnd(6)}`, store: hexOf }),
  add({ role: 'ativa', name: 'Ensaio Legado (texto puro)', username: 'legado.teste', password: `legado${rnd(4)}`, store: p => `  ${p}  ` }),
  add({ role: 'ativa', name: 'Ensaio Email (senha trocada)', email: `ensaio.email.${tag}@example.com`, username: 'ensaio.email', password: `Email ${rnd(6)}`, store: hexOf, changed: true }),
  add({ role: 'inativa', name: 'Ensaio Inativa', email: `ensaio.inativa.${tag}@example.com`, password: `Inativa${rnd(5)}`, store: hexOf, active: false }),
  add({ role: 'curso', list: 'courseStudents', name: 'Ensaio Curso', email: `ensaio.curso.${tag}@example.com`, password: `Curso${rnd(6)}`, store: hexOf }),
]
const A = profile.alunas, S = profile.senhas
const want = { students: Math.max(A.particulares, 6), courseStudents: Math.max(A.curso, 1) }
const have = l => learners.filter(r => r.list === l).length
// Password kinds still to hand out, as in the profile (the featured ones count).
const pool = [
  ...Array(Math.max(0, S.textoPuro - 1 - S.textoPuroCurta)).fill('plain'),
  ...Array(S.textoPuroCurta).fill('plainShort'),
  ...Array(S.semSenha).fill('none'),
  ...Array(Math.max(0, S.trocadas - 1)).fill('changed'),
]
let n = 0
for (const list of ['students', 'courseStudents']) while (have(list) < want[list]) {
  n++
  const kind = pool.shift() || 'hex'
  const loginKind = list === 'courseStudents' ? 'email'
    : learners.filter(r => r.list === 'students' && r.username && !r.email).length < A.soUsuario ? 'username'
    : learners.filter(r => r.list === 'students' && r.username && r.email).length < A.usuarioEEmail ? 'both' : 'email'
  const nonAscii = loginKind !== 'email' && learners.filter(r => r.username && /[^a-z0-9._-]/.test(r.username.normalize('NFC'))).length < A.usuarioNaoAscii
  const username = loginKind === 'email' ? undefined : `${nonAscii ? 'ficticía' : 'ficticia'}${String(n).padStart(4, '0')}`
  const email = loginKind === 'username' ? undefined : `ficticia${String(n).padStart(4, '0')}.${tag}@example.com`
  const password = kind === 'plainShort' ? rnd(5) : `Ficticia ${rnd(6)}`
  add({
    list, role: 'extra', name: `Aluna Fictícia ${String(n).padStart(4, '0')}`, username, email, password,
    store: kind === 'plain' || kind === 'plainShort' ? (p => ` ${p} `) : kind === 'none' ? (() => null) : hexOf,
    changed: kind === 'changed', active: learners.filter(r => r.active === false).length < A.inativas ? false : true,
  })
}

// ---- the old-format node ----
const node = { lang: 'pt', teacherPass: `ficticia-${rnd(8)}`, students: [], courseStudents: [] }
const logins = []
for (const r of learners) {
  const rec = { id: r.id, name: r.name, avatar: 'Lily', active: r.active, createdAt: day(learners.indexOf(r)), phone: `11 9${String(1000000 + learners.indexOf(r)).slice(-7)}-0000` }
  if (r.email) rec.email = r.email
  if (r.username) rec.username = r.username
  if (r.list === 'courseStudents') { const j = pick(journeyIds, learners.indexOf(r)); Object.assign(rec, { jid: j, jids: [j], level: 'beginner' }); delete rec.phone }
  let current = r.password
  if (r.changed) {
    // A changed password: the old one stays in the record, the new one in pwd_<id>, which wins.
    rec.password = hexOf(`Antiga ${rnd(6)}`)
    current = `Nova ${rnd(6)}`
    node[`pwd_${r.id}`] = hexOf(current)
  } else {
    const stored = r.store(r.password)
    if (stored != null) rec.password = stored
    else current = null
  }
  node[r.list].push(rec)
  const login = r.email || r.username
  if (current != null) logins.push({ id: r.id, role: r.role, email: r.email || undefined, login, typed: r.typed || login, password: current, what: `${r.name} — entra com "${r.typed || login}"` })
}

// ---- per-learner data, sized by the profile ----
const fam = f => profile.chaves[f] || null
const stats = f => fam(f) || { chaves: 0, itensP50: 2, itensMax: 3, bytesP50: 40, bytesMax: 120 }
const items = (f, i) => (i === 0 ? stats(f).itensMax : stats(f).itensP50) || 1
const bytesPerItem = (f, i) => Math.max(8, Math.round((i === 0 ? stats(f).bytesMax : stats(f).bytesP50) / Math.max(1, items(f, i))) - 40)
const students = learners.filter(r => r.list === 'students'), course = learners.filter(r => r.list === 'courseStudents')
const COURSE_ONLY = new Set(['cjsd', 'chab', 'cq', 'cjt', 'cjrn'])
let hwItems = 0, hwDone = 0
const hwTotal = Math.max(profile.tarefas.itens, 2 * students.length)
const hwDoneTotal = Math.max(profile.tarefas.feitas, 1)

// Shapes of the families the app uses (taken from the components).
const shapes = {
  lv: (id, i) => [`lv_${id}`, pick(LEVELS, i)],
  jrn: (id, i) => [`jrn_${id}`, pick(journeyIds, i)],
  cjrn: (id, i) => [`cjrn_${id}`, pick(journeyIds, i)],
  jsd: (id, i) => [`jsd_${id}`, Object.fromEntries(taskIds.slice(i, i + items('jsd', i)).map(t => [t, true]))],
  cjsd: (id, i) => [`cjsd_${id}`, Object.fromEntries(taskIds.slice(i, i + items('cjsd', i)).map(t => [t, true]))],
  hw: (id, i) => {
    const k = Math.max(2, Math.round(hwTotal / Math.min(students.length, fam('hw')?.chaves || students.length)))
    return [`hw_${id}`, Array.from({ length: i === 0 ? Math.max(k, items('hw', 0)) : k }, (_, j) => {
      hwItems++
      const done = hwDone < hwDoneTotal && j < Math.ceil(hwDoneTotal / students.length) ? (hwDone++, true) : false
      return { id: `h${j + 1}`, en: text(bytesPerItem('hw', i) / 2), pt: text(bytesPerItem('hw', i) / 2), cat: pick(CATS, j), ...(j % 2 ? { due: day(j) } : {}), done }
    })]
  },
  fb: (id, i) => [`fb_${id}`, text((i === 0 ? stats('fb').bytesMax : stats('fb').bytesP50) || 40)],
  ig: (id, i) => [`ig_${id}`, text((i === 0 ? stats('ig').bytesMax : stats('ig').bytesP50) || 40)],
  in: (id, i) => [`in_${id}`, text((i === 0 ? stats('in').bytesMax : stats('in').bytesP50) || 40)],
  welcome: (id, i) => [`welcome_${id}`, text((i === 0 ? stats('welcome').bytesMax : stats('welcome').bytesP50) || 40)],
  avatar: (id) => [`avatar_${id}`, 'Lily'],
  seenTour: (id) => [`seenTour_${id}`, true],
  seenWelcome: (id) => [`seenWelcome_${id}`, true],
  hab: (id, i) => [`hab_${id}`, Object.fromEntries(Array.from({ length: items('hab', i) }, (_, d) => [day(d), { [pick(STUDY_HABITS, d).id]: true }]))],
  chab: (id, i) => [`chab_${id}`, Object.fromEntries(Array.from({ length: items('chab', i) }, (_, d) => [day(d), { read: true }]))],
  resv: (id, i) => [`resv_${id}`, Object.fromEntries(Array.from({ length: items('resv', i) }, (_, d) => [`r${d}`, true]))],
  actScore: (id, i) => [`actScore_${id}_${pick(taskIds, i)}`, 50 + (i % 50)],
  cq: (id, i) => [`cq_${id}`, Array.from({ length: items('cq', i) }, (_, j) => ({ id: `q${j + 1}`, text: text(bytesPerItem('cq', i)), date: day(j), answer: j % 2 ? text(30) : null }))],
  diary: (id, i) => [`diary_${id}`, Array.from({ length: items('diary', i) }, (_, j) => ({ id: `d${j + 1}`, date: day(j), good: text(bytesPerItem('diary', i) / 3), improve: text(bytesPerItem('diary', i) / 3), notes: text(bytesPerItem('diary', i) / 3) }))],
  mat: (id, i) => [`mat_${id}`, Array.from({ length: items('mat', i) }, (_, j) => ({ id: `m${j + 1}`, title: text(30), url: `https://example.com/material-${j + 1}`, note: text(bytesPerItem('mat', i)) }))],
  cal: (id, i) => [`cal_${id}`, Array.from({ length: items('cal', i) }, (_, j) => ({ id: `ev${j + 1}`, title: text(20), date: day(j), type: 'class' }))],
  jt: (id, i) => [`jt_${id}_${pick(journeyIds, i)}_w${1 + (i % 4)}`, Array.from({ length: items('jt', i) }, (_, j) => ({ id: `x${j + 1}`, en: text(bytesPerItem('jt', i) / 2), pt: text(bytesPerItem('jt', i) / 2), cat: pick(CATS, j) }))],
}
// The rehearsal learners always get the families the probe needs (hw_, lv_, fb_, cq_ ...).
const ALWAYS = new Set(['lv', 'jrn', 'hw', 'fb', 'jsd', 'cq', 'cjsd', 'cjrn', 'avatar', 'seenTour'])
const MULTI = new Set(['actScore', 'jt'])
const notModeled = []
for (const f of PER_LEARNER_PREFIXES) {
  const owners = COURSE_ONLY.has(f) ? course : f === 'hw' ? students : f === 'jsd' ? students : learners
  if (!shapes[f]) { if (fam(f)?.chaves) notModeled.push(`${f} (${fam(f).chaves})`); continue }
  const target = f === 'hw' ? (fam('hw')?.chaves || students.length) : fam(f)?.chaves || 0
  const forced = owners.filter(r => r.role !== 'extra' && ALWAYS.has(f))
  const order = [...forced, ...owners.filter(r => !forced.includes(r))]
  const list = []
  for (let i = 0; list.length < Math.max(target, forced.length) && order.length; i++) list.push(order[i % order.length])
  // One key per learner, except families whose key also names a task or week.
  const got = new Set()
  list.forEach((r, i) => {
    if (!MULTI.has(f) && got.has(r.id)) return
    got.add(r.id)
    const [k, v] = shapes[f](r.id, i)
    if (node[k] === undefined) node[k] = v
  })
}

// ---- teacher content and teacher-only keys (valid references) ----
const allIds = learners.map(r => r.id)
const contentN = f => fam(f)?.chaves || 2
for (let i = 0; i < contentN('jBase'); i++) {
  const j = JOURNEYS[i % JOURNEYS.length], w = 1 + Math.floor(i / JOURNEYS.length)
  node[`jBase_${j.id}_w${w}`] = Array.from({ length: items('jBase', i) }, (_, t) => ({ id: `jb_${i}_${t}`, en: text(bytesPerItem('jBase', i) / 2), pt: text(bytesPerItem('jBase', i) / 2), cat: pick(CATS, t) }))
}
for (let i = 0; i < contentN('acts'); i++) {
  const t = pick(taskIds, i), j = JOURNEYS.find(jj => jj.weeks.some(w => w.tasks.some(x => x.id === t)))
  const w = j.weeks.find(ww => ww.tasks.some(x => x.id === t)).week
  node[`acts_${j.id}_w${w}_${t}`] = Array.from({ length: items('acts', i) }, (_, q) => ({ id: `${t}_f${q}`, type: 'tf', prompt: text(bytesPerItem('acts', i)), answer: q % 2 === 0 }))
}
node.payments = Array.from({ length: Math.max(items('payments', 0), 1) }, (_, i) => {
  const r = learners[i % learners.length]
  return { id: `pay_${i + 1}`, name: r.name, sid: r.id, type: 'mensal', amount: 300, month: `2026-${String(1 + (i % 12)).padStart(2, '0')}`, dueDay: 5, status: i % 3 ? 'pago' : 'pendente', paidDetail: null }
})
node.cadastros_pendentes = Array.from({ length: items('cadastros_pendentes', 0) }, (_, i) => ({ id: `cp${i + 1}`, nome: `Cadastro Fictício ${i + 1}`, email: `cadastro${i + 1}.${tag}@example.com`, telefone: '11 90000-0000', senha: `ficticia${rnd(4)}` }))
node.cal_global = Array.from({ length: Math.max(items('cal_global', 0), 1) }, (_, i) => ({ id: `evg${i + 1}`, title: text(20), date: day(i), type: 'class' }))

// ---- self-check of the relations, then write ----
const ownerOk = k => allIds.some(id => k.endsWith(`_${id}`) || k.includes(`_${id}_`))
const perLearnerKeys = Object.keys(node).filter(k => k !== 'cal_global' && PER_LEARNER_PREFIXES.includes(k.slice(0, k.indexOf('_'))))
const orphans = perLearnerKeys.filter(k => !ownerOk(k))
const badPay = node.payments.filter(p => !allIds.includes(p.sid))
if (orphans.length || badPay.length) { console.error(`Erro interno: relações inválidas (${orphans.length} chaves sem dona, ${badPay.length} pagamentos sem aluna).`); process.exit(1) }

// Exclusive creation ('wx'): fails instead of overwriting, even if a file appeared
// after the check above. On failure, remove only what THIS run created.
const created = []
try {
  for (const [file, data] of [
    [targets[0], { talkscape_v1: node }],
    [targets[1], logins.filter(l => l.role !== 'extra')],
    [targets[2], logins],
  ]) { writeFileSync(file, JSON.stringify(data, null, 1), { flag: 'wx' }); created.push(file) }
} catch (e) {
  for (const f of created) unlinkSync(f)
  console.error(`Recusado: não foi possível criar ${e.path || ''} (${e.code === 'EEXIST' ? 'o arquivo já existe' : e.code || e.message}). Nada foi gravado.`)
  process.exit(1)
}
console.log(`Export FICTÍCIO: ${have('students')} alunas particulares, ${have('courseStudents')} de curso, ${learners.filter(r => r.active === false).length} inativas, ${Object.keys(node).length} chaves, ${hwItems} tarefas (${hwDone} feitas).`)
console.log(`Perfil usado: ${perfilPath ? perfilPath : 'padrão (sem --perfil)'}`)
if (notModeled.length) console.log(`Tipos de chave do perfil que o gerador não reproduz (formato não modelado; só a professora os vê): ${notModeled.join(', ')}`)
console.log(`\nAlunas de ensaio (logins e senhas): ${stem}.logins.json`)
for (const l of logins.filter(x => x.role !== 'extra')) console.log(`  [${l.role}] ${l.what}`)
