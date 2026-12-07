# TalkScape

**Your language. Your world. Your journey.**
TalkScape by Renata, a language-learning platform built on language as social practice. It runs as a website and as an installable Progressive Web App.

## Requirements
- **Node 22 or newer** (declared in `package.json` → `engines`; check with `node --version`). Tested on Node 22.23.5.
  - Node 18 and 20 are end-of-life (April 2025 and April 2026) and are not supported.
  - On Windows, `npm run test:migration` relies on Node itself expanding `tests/migration/*.test.mjs` (the Windows command prompt does not), which Node 20 cannot do.
- `npm run test:migration` needs no special rights on any system. The only exception is `tests/migration/optional-links.test.mjs`, which adds checks with symbolic links: on Windows without Developer Mode or admin rights it is reported as **skipped**, with the reason. Every other test must pass.

## Development
```bash
npm ci
npm run dev        # local dev server (service worker disabled in dev)
npm run build      # production build + service worker → dist/
npm run preview    # serve the production build locally (tests PWA/offline)
npm run icons      # regenerate public/icons/* from scripts/icon-art.mjs
```

Deploy: `firebase deploy --only hosting` (project `talkscape-by-renata`).

> ⚠️ **Do not deploy this version on its own.** It requires Firebase Authentication accounts and the migrated data layout. Follow the cutover in `docs/SECURITY.md` §5. It starts with a rehearsal in a separate Firebase project; recovery (§6) never reopens the database.

## Configuration
There are **no secret environment variables**. Do not put passwords or keys in `VITE_*` variables: Vite copies them in plain text into the public JavaScript.
Access control is enforced by Firebase Authentication and `database.rules.json`. See `docs/SECURITY.md` for the roles, the rules, and the step-by-step production cutover.

## Tests
```bash
npm run test:migration  # offline tests of the migration scripts (hash conversion, canaries, re-runs)
npm run test:rules      # Security Rules + lockdown rules in the Firebase emulators (needs firebase-tools + Java)
npm run test:probe      # the published-rules probe against the emulators, with correct and deliberately broken rules
npm run emulators       # local Auth + Database emulators; then: node tests/emulator/seed.mjs
```
End-to-end (Playwright): `tests/emulator/app.e2e.cjs` (app against the emulators) and `tests/emulator/maintenance.e2e.cjs` (maintenance switch). Instructions are at the top of each file.

## Docs
- `docs/AUDIT.md`: architecture, data model, security findings, migration plan.
- `docs/PWA.md`: manifest, service worker, caching, update and offline behaviour.
- `docs/SECURITY.md`: authentication, roles, Security Rules, migration and rollback.
- `docs/ENSAIO.md`: step-by-step rehearsal of the migration in the separate project `talkscapensaio` (`npm run build:ensaio`, `-P ensaio`). The real backup is only checked locally (`prepare.mjs --check-only`); the rehearsal project receives fictitious data and accounts only (`synthetic-export.mjs`).
