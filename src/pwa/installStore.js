// Tracks whether TalkScape can be installed as an app on this device.
// Imported from main.jsx so the `beforeinstallprompt` event is captured even
// if it fires before React mounts.
import { useSyncExternalStore } from 'react'

const DISMISS_KEY = 'ts_install_dismissed_at'
const DISMISS_DAYS = 30

let deferredPrompt = null
let installed = false
const listeners = new Set()
const emit = () => { snapshot = compute(); listeners.forEach(l => l()) }

const isStandalone = () =>
  typeof window !== 'undefined' &&
  (window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true)

// iOS/iPadOS Safari has no install prompt: we show "Share → Add to Home Screen" instructions instead.
const isIos = () => {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent
  const iDevice = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const otherBrowser = /CriOS|FxiOS|EdgiOS|OPiOS/.test(ua) // only Safari can add to home screen on older iOS
  return iDevice && !otherBrowser
}

const recentlyDismissed = () => {
  try {
    const at = Number(localStorage.getItem(DISMISS_KEY) || 0)
    return at && Date.now() - at < DISMISS_DAYS * 86400000
  } catch { return false }
}

function compute() {
  const standalone = installed || isStandalone()
  return {
    standalone,
    canPrompt: !standalone && !!deferredPrompt,
    iosManual: !standalone && !deferredPrompt && isIos(),
    dismissed: recentlyDismissed(),
  }
}
let snapshot = compute()

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault() // we show our own, less intrusive invitation
    deferredPrompt = e
    emit()
  })
  window.addEventListener('appinstalled', () => {
    installed = true
    deferredPrompt = null
    emit()
  })
}

export async function promptInstall() {
  if (!deferredPrompt) return 'unavailable'
  const e = deferredPrompt
  deferredPrompt = null // a prompt event can only be used once
  await e.prompt()
  const { outcome } = await e.userChoice
  emit()
  return outcome // 'accepted' | 'dismissed'
}

export function dismissInstall() {
  try { localStorage.setItem(DISMISS_KEY, String(Date.now())) } catch { /* private mode */ }
  emit()
}

const subscribe = l => { listeners.add(l); return () => listeners.delete(l) }
export const useInstallState = () => useSyncExternalStore(subscribe, () => snapshot, () => snapshot)
