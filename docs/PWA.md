# TalkScape as a Progressive Web App (Phase 2)

## What is in place
| Piece | Where |
|---|---|
| Manifest (name, colours, icons, standalone, pt-BR) | `vite.config.js` → generated `dist/manifest.webmanifest` |
| Icons (192, 512, maskable 512, Apple 180, favicon, SVG) | `public/icons/`, generated from `scripts/icon-art.mjs` by `npm run icons` |
| Service worker (Workbox `generateSW`) | `vite.config.js` → `dist/sw.js` |
| Update notification | `src/pwa/PwaLayer.jsx` ("Nova versão do TalkScape" toast) |
| Install invitation (Android/desktop prompt, iOS instructions) | `src/pwa/installStore.js` and `PwaLayer.jsx` |
| Offline indicator and offline-aware login screen | `PwaLayer.jsx`, `App.jsx` |
| Boot splash before JS loads | `index.html` |
| Cache headers for the update strategy | `firebase.json` |

## Caching policy
- **Precached:** only the versioned build output (HTML shell, JS/CSS chunks, icons, hero image). Journey content inside the bundle is the public curriculum, not learner data.
- **Runtime-cached:** Google Fonts only.
- **Never cached by the service worker:** anything from Firebase. Learner data goes through the RTDB websocket and is held only in memory by the SDK.
- Navigations fall back to the cached `index.html` when offline, except under `/__/`, which Firebase reserves.

## Update strategy
`registerType: 'prompt'`: when a new deploy is detected (on load and then every hour), the new worker waits and the user sees a toast. Choosing **Atualizar** waits 1.2 s, so any pending debounced save can finish, then activates the new version and reloads. **Depois** keeps the current version until the next visit. On Firebase Hosting, `sw.js`, `workbox-*.js`, `index.html` and the manifest are served with `no-cache`, while `/assets/**` is immutable, so a deploy is picked up right away.

## Offline behaviour
- The public landing page works fully offline once it has been visited.
- An open learner session keeps working offline. Checkmarks are queued by Firebase and sync when the connection returns, as long as the app stays open, and the offline pill says so.
- Signing in needs a connection. The loading screen says this and offers a way back home instead of spinning forever.
- Not offline yet: external resources (YouTube, British Council). Renata's photo is now bundled (`src/assets/renata.jpg`) and precached, so it shows offline too.

## Install behaviour
- Chrome/Edge/Android: a discreet card appears on the learner home screens, or after 25 s on the landing page. It never appears over login forms or in the teacher area. Dismissing it hides it for 30 days.
- iOS Safari: the same card shows the "Compartilhar → Adicionar à Tela de Início" instructions.
- Once installed (standalone mode), nothing is shown.

## How it was tested
Playwright with Chromium, against `vite preview` of the production build, with all requests to the live database blocked:
manifest fields and icons · service worker activates · precache contains no Firebase URLs · the landing page opens no database connection and loads no learner chunks · offline reload and offline deep link render · offline login shows its message and the way back works · full update cycle (offline-ready → new build → toast → Atualizar → new worker active) · install card timing, native prompt call, dismissal memory, iOS instructions · dev server still renders.

## Manual checks still needed on real devices
These checks are part of the rehearsal, on the separate project `talkscapensaio` with fictitious data, before the production cutover: `docs/ENSAIO.md`, step 12.3.

1. After deploying, open Chrome DevTools → Application → Manifest and check that there are no errors, including under *Installability*. (Recent Chrome versions no longer have a PWA category in Lighthouse.)
2. Install on an Android phone and on an iPhone (Safari → Share → Add to Home Screen), and check the icon, the splash and the status-bar colour.
3. Turn on airplane mode in the installed app and reopen it.
