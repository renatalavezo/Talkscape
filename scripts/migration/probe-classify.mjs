// Used by probe-rules.mjs. Pure JS, no network.
// What a Realtime Database REST response proves. Only two answers count:
//   'permitido' — HTTP 200;
//   'negado'    — HTTP 401 with {"error": "Permission denied"}: what the database
//                 answers when a rule (.read, .write or .validate) refuses.
// Anything else is an ERROR (network, authentication, configuration, invalid
// path or data, server, rate limit, ...) and proves nothing: the check fails,
// whatever result was expected.
export function classifyResponse(status, error) {
  const e = String(error ?? '').slice(0, 160)
  if (status === 200) return { kind: 'permitido' }
  if (status === 401 && /^permission denied$/i.test(e.trim())) return { kind: 'negado' }
  if (status === 0) return { kind: 'erro', why: `erro de rede (${e})` }
  if (status === 401 || status === 403) return { kind: 'erro', why: `erro de autenticação (${e || 'sem detalhe'})` }
  if (status === 400) return { kind: 'erro', why: `caminho ou dado inválido (${e || 'sem detalhe'})` }
  if (status === 404 || status === 423) return { kind: 'erro', why: `erro de configuração: banco inexistente, desativado ou URL errada (${e || 'sem detalhe'})` }
  if (status === 429) return { kind: 'erro', why: `limite de requisições (${e || 'sem detalhe'})` }
  if (status >= 500) return { kind: 'erro', why: `erro do servidor (${e || 'sem detalhe'})` }
  return { kind: 'erro', why: `resposta inesperada (${e || 'sem detalhe'})` }
}
