// The rehearsal PROFILE (perfil.json): the only thing that leaves the real
// backup. Integer counts under a fixed set of field names, plus ONE fixed text
// value: the format identifier "formato": "talkscape-perfil-v1". No ids, names,
// emails, phones, passwords, keys, dates or any other text from the data.
// Pure JS, offline.
//
// prepare.mjs --check-only --perfil <file> writes it; synthetic-export.mjs
// reads it. Both call validateProfile(), which rejects anything that is not
// exactly this shape, so the generator cannot be fed the backup itself.
import { LEARNER_READABLE, TEACHER_PRIVATE, CONTENT_PREFIXES } from '../../src/data/paths.js'

export const PROFILE_FORMAT = 'talkscape-perfil-v1'

// Key families measured (the app's own prefixes, never the data's ids).
export const PER_LEARNER_PREFIXES = [...new Set([...LEARNER_READABLE, ...TEACHER_PRIVATE])]
export const CONTENT = CONTENT_PREFIXES.map(p => p.replace(/_$/, ''))
export const TOP_LEVEL = ['payments', 'cadastros_pendentes', 'cal_global']
export const FAMILIES = [...PER_LEARNER_PREFIXES, ...CONTENT, ...TOP_LEVEL]

export const SECTIONS = {
  alunas: ['particulares', 'curso', 'inativas', 'soUsuario', 'usuarioEEmail', 'soEmail', 'usuarioNaoAscii', 'semLogin'],
  senhas: ['hex', 'textoPuro', 'textoPuroCurta', 'trocadas', 'semSenha', 'desconhecidas'],
  tarefas: ['itens', 'feitas'],
}
export const FAMILY_FIELDS = ['chaves', 'itensP50', 'itensMax', 'bytesP50', 'bytesMax']
const MAX = 1_000_000

// Rounds a size to 2 significant digits (sizes are only needed approximately).
export const roundSize = n => {
  if (n < 100) return n
  const p = 10 ** (Math.floor(Math.log10(n)) - 1)
  return Math.round(n / p) * p
}

const isCount = v => Number.isInteger(v) && v >= 0 && v <= MAX
const exactKeys = (obj, allowed, where) => {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error(`${where}: precisa ser um objeto`)
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) throw new Error(`${where}: campo não permitido "${k.slice(0, 40)}"`)
}

// Throws unless `p` is exactly a profile: fixed names, non-negative integers.
export function validateProfile(p) {
  exactKeys(p, ['formato', ...Object.keys(SECTIONS), 'chaves', 'outrasChaves'], 'perfil')
  if (p.formato !== PROFILE_FORMAT) throw new Error(`perfil: formato precisa ser "${PROFILE_FORMAT}"`)
  for (const [section, fields] of Object.entries(SECTIONS)) {
    exactKeys(p[section], fields, section)
    for (const f of fields) if (!isCount(p[section][f])) throw new Error(`${section}.${f}: precisa ser um número inteiro de 0 a ${MAX}`)
  }
  exactKeys(p.chaves, FAMILIES, 'chaves')
  for (const [fam, v] of Object.entries(p.chaves)) {
    exactKeys(v, FAMILY_FIELDS, `chaves.${fam}`)
    for (const f of FAMILY_FIELDS) if (!isCount(v[f])) throw new Error(`chaves.${fam}.${f}: precisa ser um número inteiro de 0 a ${MAX}`)
  }
  if (!isCount(p.outrasChaves)) throw new Error('outrasChaves: precisa ser um número inteiro')
  return p
}

const pct = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : 0)
// Summary of a list of numbers, with sizes rounded.
export function sizeStats(items, bytes) {
  const i = [...items].sort((a, b) => a - b), b = [...bytes].sort((a, b) => a - b)
  return { chaves: items.length, itensP50: pct(i, 0.5), itensMax: i.at(-1) ?? 0, bytesP50: roundSize(pct(b, 0.5)), bytesMax: roundSize(b.at(-1) ?? 0) }
}
