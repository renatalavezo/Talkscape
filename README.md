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

## Configuration
- `VITE_TEACHER_PASS` (in `.env`, see `.env.example`): **must be set** for production builds. Without it, the teacher-area fallback password is a known default. This shared password is temporary until Phase 4 (see `docs/AUDIT.md`).

## Docs
- `docs/AUDIT.md`: architecture, data model, security findings, migration plan.
- `docs/PWA.md`: manifest, service worker, caching, update and offline behaviour.
