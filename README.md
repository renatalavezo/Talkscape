# TalkScape

**Your language. Your world. Your journey.**
TalkScape by Renata, a language-learning platform built on language as social practice. It runs as a website and as an installable Progressive Web App.

## Development
```bash
npm ci
npm run dev        # local dev server (service worker disabled in dev)
npm run build      # production build + service worker → dist/
npm run preview    # serve the production build locally (tests PWA/offline)
npm run icons      # regenerate public/icons/* from scripts/icon-art.mjs
```

Deploy: `firebase deploy --only hosting` (project `talkscape-by-renata`).

> ⚠️ **Do not deploy this version on its own.** It requires Firebase Authentication accounts and the migrated data layout. Follow the cutover in `docs/SECURITY.md` §3, which deploys the rules, migrates the data and then deploys hosting, in that order.

## Configuration
There are **no secret environment variables**. Do not put passwords or keys in `VITE_*` variables: Vite copies them in plain text into the public JavaScript.
Access control is enforced by Firebase Authentication and `database.rules.json`. See `docs/SECURITY.md` for the roles, the rules, and the step-by-step production cutover.

## Tests
```bash
npm run test:rules   # Security Rules tests in the Firebase emulators (needs firebase-tools + Java)
npm run emulators    # local Auth + Database emulators; then: node tests/emulator/seed.mjs
```

## Docs
- `docs/AUDIT.md`: architecture, data model, security findings, migration plan.
- `docs/PWA.md`: manifest, service worker, caching, update and offline behaviour.
- `docs/SECURITY.md`: authentication, roles, Security Rules, migration and rollback.
