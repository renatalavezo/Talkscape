// App-level PWA UI: service-worker update toast, offline-ready note,
// offline banner and a discreet install invitation.
// Rendered once from App.jsx, above every view.
import { useEffect, useState } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { D } from '../constants/dashColors'
import Icon from '../components/Icon'
import { useOnlineStatus } from './useOnlineStatus'
import { useInstallState, promptInstall, dismissInstall } from './installStore'

const UPDATE_CHECK_MS = 60 * 60 * 1000 // look for a new version hourly
// The app debounces database writes by 800 ms (App.jsx). Waiting a little
// longer before reloading lets a just-made change finish saving.
const RELOAD_GRACE_MS = 1200

const COPY = {
  pt: {
    updateTitle: 'Nova versão do TalkScape',
    updateBody: 'Atualize para receber as melhorias mais recentes. Seu progresso fica salvo.',
    update: 'Atualizar', later: 'Depois', updating: 'Atualizando…',
    offlineReady: 'Pronto! O TalkScape agora abre mesmo sem internet.',
    offline: 'Você está offline.',
    offlinePublic: 'Algumas partes precisam de internet.',
    offlineData: 'O que você marcar sincroniza quando a conexão voltar — mantenha o app aberto.',
    installTitle: 'Leve o TalkScape com você',
    installBody: 'Instale o app na sua tela inicial para voltar às suas jornadas com um toque.',
    iosBody: 'No Safari, toque em Compartilhar e depois em “Adicionar à Tela de Início”.',
    install: 'Instalar', notNow: 'Agora não', close: 'Fechar',
  },
  en: {
    updateTitle: 'A new version of TalkScape',
    updateBody: 'Update to get the latest improvements. Your progress stays saved.',
    update: 'Update', later: 'Later', updating: 'Updating…',
    offlineReady: 'Ready! TalkScape now opens even without internet.',
    offline: "You're offline.",
    offlinePublic: 'Some parts need an internet connection.',
    offlineData: "What you check off will sync when you're back online — keep the app open.",
    installTitle: 'Take TalkScape with you',
    installBody: 'Install the app on your home screen to get back to your journeys in one tap.',
    iosBody: 'In Safari, tap Share and then “Add to Home Screen”.',
    install: 'Install', notNow: 'Not now', close: 'Close',
  },
}

// Views where an install invitation is welcome. Never over login forms or the
// teacher area; on the public landing page only after the visitor has stayed a while.
const INSTALL_VIEWS = new Set(['student', 'course', 'landing'])
const LANDING_DELAY_MS = 25000
// Views that read/write learner data through the realtime database.
const DATA_VIEWS = new Set(['student', 'preview', 'course', 'course-preview', 'teacher'])

const card = {
  background: D.surface, color: D.ink, border: `1px solid ${D.line}`, borderRadius: 18,
  boxShadow: D.shadowLg, padding: '16px 18px', fontFamily: "'Hanken Grotesk',sans-serif",
  pointerEvents: 'auto', width: '100%',
}
const btn = (primary) => ({
  fontFamily: 'inherit', fontSize: 14, fontWeight: 700, padding: '10px 16px', borderRadius: 11, cursor: 'pointer',
  border: primary ? 'none' : `1px solid ${D.line}`, background: primary ? D.terra : 'transparent', color: primary ? '#fff' : D.ink,
})

export default function PwaLayer({ lang = 'pt', view }) {
  const c = COPY[lang] || COPY.pt
  const online = useOnlineStatus()
  const install = useInstallState()
  const [updating, setUpdating] = useState(false)
  const [landingReady, setLandingReady] = useState(false)
  const [installHidden, setInstallHidden] = useState(false)

  const {
    needRefresh: [needRefresh, setNeedRefresh],
    offlineReady: [offlineReady, setOfflineReady],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, registration) {
      if (!registration) return
      setInterval(() => {
        if (navigator.onLine) registration.update().catch(() => {})
      }, UPDATE_CHECK_MS)
    },
    onRegisterError(err) { console.error('Service worker registration failed', err) },
  })

  useEffect(() => {
    if (!offlineReady) return
    const id = setTimeout(() => setOfflineReady(false), 6000)
    return () => clearTimeout(id)
  }, [offlineReady, setOfflineReady])

  useEffect(() => {
    if (view !== 'landing' || landingReady) return
    const id = setTimeout(() => setLandingReady(true), LANDING_DELAY_MS)
    return () => clearTimeout(id)
  }, [view, landingReady])

  const doUpdate = () => {
    setUpdating(true)
    setTimeout(() => updateServiceWorker(true), RELOAD_GRACE_MS)
  }

  const installEligible = INSTALL_VIEWS.has(view) && (view !== 'landing' || landingReady)
  const showInstall = !installHidden && !install.dismissed && installEligible && (install.canPrompt || install.iosManual) && !needRefresh

  const onInstall = async () => {
    const outcome = await promptInstall()
    if (outcome !== 'accepted') dismissInstall()
    setInstallHidden(true)
  }
  const onDismissInstall = () => { dismissInstall(); setInstallHidden(true) }

  return (
    <>

      <div aria-live="polite"
        style={{ position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 90, padding: '0 14px calc(14px + env(safe-area-inset-bottom))', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, pointerEvents: 'none' }}>
        <div style={{ width: '100%', maxWidth: 420, display: 'flex', flexDirection: 'column', gap: 10 }}>

          {!online && (
            // pointer-events stay off so the pill never blocks the page underneath
            <div role="status"
              style={{ alignSelf: 'center', background: D.ink, color: '#F9F1E9', borderRadius: 14, padding: '9px 14px', fontFamily: "'Hanken Grotesk',sans-serif", fontSize: 13, lineHeight: 1.45, display: 'flex', alignItems: 'flex-start', gap: 8, boxShadow: D.shadowLg }}>
              <Icon name="warning" size={14} color={D.orangeSoft} style={{ marginTop: 2 }} />
              <span><strong>{c.offline}</strong> {DATA_VIEWS.has(view) ? c.offlineData : c.offlinePublic}</span>
            </div>
          )}

          {needRefresh && (
            <div role="alertdialog" aria-labelledby="ts-upd-t" aria-describedby="ts-upd-b" style={card}>
              <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
                <span style={{ width: 36, height: 36, borderRadius: 11, background: D.mossSoft, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <Icon name="refresh" size={18} color={D.moss} />
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <p id="ts-upd-t" style={{ fontWeight: 700, fontSize: 15 }}>{c.updateTitle}</p>
                  <p id="ts-upd-b" style={{ fontSize: 13.5, color: D.muted, marginTop: 3, lineHeight: 1.5 }}>{c.updateBody}</p>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
                <button style={btn(false)} onClick={() => setNeedRefresh(false)} disabled={updating}>{c.later}</button>
                <button style={{ ...btn(true), opacity: updating ? 0.7 : 1 }} onClick={doUpdate} disabled={updating}>{updating ? c.updating : c.update}</button>
              </div>
            </div>
          )}

          {offlineReady && !needRefresh && (
            <div role="status" style={{ ...card, display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px' }}>
              <Icon name="checkCircle" size={18} color={D.moss} />
              <span style={{ flex: 1, fontSize: 14 }}>{c.offlineReady}</span>
              <button aria-label={c.close} onClick={() => setOfflineReady(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4, display: 'flex' }}>
                <Icon name="close" size={16} color={D.muted} />
              </button>
            </div>
          )}

          {showInstall && (
            <div role="dialog" aria-labelledby="ts-inst-t" style={card}>
              <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
                <img src="/icons/pwa-192.png" alt="" width={40} height={40} style={{ borderRadius: 11, flexShrink: 0 }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <p id="ts-inst-t" style={{ fontWeight: 700, fontSize: 15 }}>{c.installTitle}</p>
                  <p style={{ fontSize: 13.5, color: D.muted, marginTop: 3, lineHeight: 1.5 }}>{install.canPrompt ? c.installBody : c.iosBody}</p>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
                <button style={btn(false)} onClick={onDismissInstall}>{install.canPrompt ? c.notNow : c.close}</button>
                {install.canPrompt && <button style={btn(true)} onClick={onInstall}>{c.install}</button>}
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  )
}
