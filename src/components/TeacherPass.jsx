import { B } from '../constants/colors'
import { ir, pp, S } from '../constants/styles'
import Logo from './Logo'
import Icon from './Icon'

// Teacher sign-in with her own Firebase Authentication account.
// Access to the dashboard's data is granted by the server (database.rules.json),
// only to accounts with roles/{uid} = "teacher" | "admin".
export default function TeacherPass({ lang, email, setEmail, pass, setPass, err, busy, onSubmit, onBack }) {
  const pt = lang === 'pt'
  const onKey = e => e.key === 'Enter' && onSubmit()
  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: `linear-gradient(145deg,${B.marrom},${B.laranja})` }}>
      <form className="fu" onSubmit={e => { e.preventDefault(); onSubmit() }}
        style={{ background: B.white, borderRadius: 24, padding: '44px 36px', maxWidth: 380, width: '92%', textAlign: 'center', boxShadow: '0 40px 80px rgba(44,24,16,0.3)' }}>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 16 }}><Logo h={48} /></div>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 8 }}><Icon name="lock" size={36} color={B.marrom} /></div>
        <h2 style={{ ...pp(700, 18), color: B.dark, marginBottom: 6 }}>{pt ? 'Área da professora' : 'Teacher area'}</h2>
        <p style={{ ...ir(400, 12), color: B.light, marginBottom: 20 }}>{pt ? 'Entre com sua conta de professora.' : 'Sign in with your teacher account.'}</p>

        <div style={{ textAlign: 'left', marginBottom: 10 }}>
          <label htmlFor="t-email" style={S.lbl}>Email</label>
          <input id="t-email" type="email" autoComplete="username" style={S.inp} value={email} onChange={e => setEmail(e.target.value)} onKeyDown={onKey} />
        </div>
        <div style={{ textAlign: 'left', marginBottom: 14 }}>
          <label htmlFor="t-pass" style={S.lbl}>{pt ? 'Senha' : 'Password'}</label>
          <input id="t-pass" type="password" autoComplete="current-password" style={S.inp} placeholder="••••••••" value={pass} onChange={e => setPass(e.target.value)} onKeyDown={onKey} />
        </div>
        {err && <p role="alert" style={{ ...ir(600, 12), color: B.marrom, marginBottom: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}><Icon name="warning" size={13} color={B.marrom} />{err}</p>}
        <button type="submit" disabled={busy} style={{ ...S.btn(B.marrom), width: '100%', fontSize: 14, opacity: busy ? 0.7 : 1, cursor: busy ? 'wait' : 'pointer' }}>
          {busy ? (pt ? 'Entrando…' : 'Signing in…') : (pt ? 'Entrar' : 'Sign in')}
        </button>
        <button type="button" aria-label={pt ? 'Voltar' : 'Back'}
          style={{ background: 'none', border: `1.5px solid ${B.border}`, borderRadius: 20, padding: '7px 20px', fontSize: 12, color: B.mid, cursor: 'pointer', marginTop: 14 }}
          onClick={onBack}
        >←</button>
      </form>
    </div>
  )
}
