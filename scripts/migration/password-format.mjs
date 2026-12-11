// Which stored password formats the migration knows how to convert.
// Pure JS, offline. Used by prepare.mjs (normal and --check-only).
//
// The old app (utils.checkPassword at 258ac60) did:
//   if (!stored) return false
//   if (/^[0-9a-f]{64}$/.test(stored)) return sha256hex(input.trim()) === stored
//   return input.trim() === stored.trim()
// and wrote new passwords (pwd_<id>, password field) as sha256hex(password.trim()).
//
// So the CONTEMPLATED formats are exactly:
//   'hex'     — a string of 64 lowercase hex chars (what the app wrote);
//   'plain'   — legacy plain text: a string with something left after trim,
//               that does not look like a hash or an encoded value;
//   'missing' — no value (undefined, null, ''): the learner could not sign in.
// Anything else is 'unknown' and BLOCKS the migration, because we cannot be sure
// the old app accepted it or what the learner would type:
//   - not a string (number, boolean, object, array): `stored.trim` threw in the old app;
//   - whitespace only: nothing left after trim;
//   - looks like another hash or encoding (upper/mixed-case hex, hex of another
//     length, base64 of 32 bytes, bcrypt/argon2/scrypt/pbkdf2 strings, "sha256:" prefixes);
//   - control characters (other than tab) or longer than 256 characters.
// A changed password (pwd_<id>) was only ever written as 'hex'; plain text there is 'unknown'.

const HASH_LIKE = [
  [/^[0-9a-fA-F]{32,}$/, 'parece um hash (hexadecimal fora do formato do app)'],
  [/^[A-Za-z0-9+/]{43}=$/, 'parece um hash em base64'],
  [/^[A-Za-z0-9_-]{43}$/, 'parece um hash em base64url'],
  [/^\$(2[abxy]?|argon2(id|i|d)?|scrypt|pbkdf2[^$]*|[0-9a-z]{1,2})\$/, 'parece um hash bcrypt/argon2/scrypt/pbkdf2'],
  [/^(sha|md5|sha1|sha256|sha512|pbkdf2)[:$]/i, 'tem prefixo de algoritmo de hash'],
]

export function classifyStoredPassword(value, { source = 'password' } = {}) {
  if (value === undefined || value === null || value === '') return { kind: 'missing' }
  if (typeof value !== 'string') return { kind: 'unknown', why: `não é texto (${Array.isArray(value) ? 'lista' : typeof value})` }
  if (/^[0-9a-f]{64}$/.test(value)) return { kind: 'hex' }
  if (source === 'pwd') return { kind: 'unknown', why: 'senha trocada (pwd_) que não é o hash SHA-256 que o app gravava' }
  if (value.trim() === '') return { kind: 'unknown', why: 'só espaços' }
  if (value.length > 256) return { kind: 'unknown', why: 'mais de 256 caracteres' }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000a-\u001f\u007f]/.test(value)) return { kind: 'unknown', why: 'caracteres de controle' }
  for (const [re, why] of HASH_LIKE) if (re.test(value.trim())) return { kind: 'unknown', why }
  return { kind: 'plain' }
}
