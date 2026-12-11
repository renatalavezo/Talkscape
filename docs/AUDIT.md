# TalkScape — Technical audit (Phase 1)

_Audited: December 2026, branch `claude/wizardly-cori-51hq9t`, starting from `258ac60`._

## 1. Current architecture

| Layer | What exists |
|---|---|
| Build | Vite 5 + `@vitejs/plugin-react`, plain JavaScript (JSX), no TypeScript, no tests, no linter |
| UI | React 18, **inline styles only** (no CSS framework), `lucide-react` icons mapped through `src/components/Icon.jsx` |
| Routing | **None.** `App.jsx` holds a `view` string in state (`landing`, `s-login`, `register`, `c-login`, `t-pass`, `student`, `preview`, `course`, `course-preview`, `teacher`). URLs never change, so there is no deep linking and the browser back button leaves the site |
| Data | **Firebase Realtime Database** (not Firestore), one node `talkscape_v1` holding the entire platform as one object |
| Auth | **Custom, in the browser.** Passwords are unsalted SHA-256 hashes (`utils.js`); there are still some plain-text passwords from before hashing. Teacher access is one shared password compared on the client |
| Firebase Auth / Firestore / Storage | **Not used** (the config contains a `storageBucket`, but nothing calls Storage) |
| Hosting | Firebase Hosting, project `talkscape-by-renata`, SPA rewrite to `/index.html` |
| i18n | `pt` / `en` toggle (`constants/translations.js` plus inline ternaries). The landing page is Portuguese only |

### Entry points and screens
- `src/main.jsx` → `src/App.jsx` (state machine, data sync, login logic).
- Public: `LandingPage` (marketing page, plans with Asaas payment links, WhatsApp CTAs, and a sign-up modal for both learner types), `StudentLogin`, `Register`, `CourseLogin`, `TeacherPass`.
- Private learner area (individual students): `StudentApp` with these tabs: Início, Jornada, Lição, Hábitos, Agenda (`CalSection`), Perfil (`AvatarBuilder`).
- Private learner area (course students, the "digital journey" product): `CourseApp` with these tabs: jornada, hábitos, dúvidas, perfil.
- Teacher: `TeacherDash` (1,400 lines): students, course students, pending sign-ups, per-student level, journey editing, diary, feedback, homework, info, calendar, journey base editor, activity editor, Financeiro (payments), settings (change the teacher password).

### How data flows
1. `App` subscribes with `onValue` to the whole `talkscape_v1` node, so **every client downloads the whole database**.
2. Changes go through `upDb(patch)` into React state. After an 800 ms debounce, `App` re-reads the whole node and `set()`s the merged object back. Every save is a full-database overwrite, and the last writer wins.
3. `studentDbSlice()` passes only the keys that end in the learner's id to learner screens. This is a **display filter, not a security boundary**: the full database is already in the browser's memory.

### Data model (flat keys inside `talkscape_v1`)
Collections: `students[]` (individual learners: id, name, email, phone, username, password hash, avatar, active), `courseStudents[]` (id, name, email, password, active, jid/jids, level), `cadastros_pendentes[]`, `payments[]`, `teacherPass`, `lang`.
Per learner (`<prefix>_<sid>`): `lv` (CEFR level), `jrn` (assigned journey), `jsd` / `cjsd` (completed journey tasks), `jt` / `cjt` / `jew` (per-learner task and week overrides), `sd` / `pt` / `ex` / `pew` (legacy level plan), `hw` (homework), `mat` (materials), `fb` (feedback), `ig` / `in` (teacher info and notes), `diary`, `welcome`, `hab` / `chab` (habits), `cal` (calendar), `cq` (course questions), `resv` (visited resources), `actScore` (activity score), `avatar`, `pwd` (changed password hash), `seenTour` / `seenWelcome`.
Global content: `jBase_<jid>_w<n>` (teacher overrides of a journey week), `acts_<jid>_w<n>_<taskId>` (teacher-edited activities), `cal_global`.

### Journeys (core experience)
- Static curriculum in `constants/journeys.js`: 9 journeys (`core`, `business`, `travel`, `conversation`, `grammar`, `academic`, `popculture`, `speaking`, `exam`). Each has `weeks[] → { week, theme{en,pt}, tasks[] }`, and a task is `{ id, en, pt, cat, link?, variations{beginner,advanced}? }`.
- Level adaptation: CEFR (`A1`–`C2`) maps to beginner / intermediate / advanced for task variations, `levelHint()` and the resource picks in `journeyResources.js`.
- Interactive activities: `defaultActivities.js` (650 KB), keyed by task id, opened in `ActivityModal`, with the score saved to `actScore_<sid>_<taskId>`.
- Progress = checked task ids. "Resume" = the first week that still has an unchecked task. Learners can open any week; **nothing forces a linear order, and that must stay true**.
- **The journey ids, week numbers and task ids are the join keys for all saved progress. They must never be renamed.**

## 2. Functionality that must be preserved
Both login types (by email, or by username for individual learners) with legacy plain-text password support · the `active` gate (sign-up does not grant access) · public sign-up from the landing page and from `Register` · the whole teacher dashboard, including preview-as-student · journey assignment, per-learner overrides, base-week overrides and activity editing · activities and scoring · habits, homework, materials, feedback, diary, calendar, course Q&A · avatars · the PT/EN toggle · the Asaas and WhatsApp links on the landing page · the Firebase Hosting setup.

## 3. Security findings (priority order)

| # | Severity | Finding |
|---|---|---|
| S1 | **Critical** | `database.rules.json` allows `.read: true, .write: true`. Anyone who knows the database URL (it is in the public bundle) can **read every learner's name, email, phone, password hash, payment records and the teacher password**, and can rewrite or delete the whole database. |
| S2 | **Critical** | Teacher access compares the input with `db.teacherPass` (stored in plain text and publicly readable) or with the build-time `VITE_TEACHER_PASS`, which **defaults to `teacher123`** when unset. Admin protection exists only on the frontend. |
| S3 | High | Password hashes are unsalted SHA-256 and some passwords are still plain text. Given S1, these can be cracked offline. |
| S4 | High | Full-database `set()` writes: two people saving at the same moment can silently overwrite each other. |
| S5 | ~~High~~ fixed | Landing-page sign-up used `dbLoad()`, which turns a failed read into `{}`, and then `set()` the root. **A network error during a public sign-up would have erased the database.** Fixed in Phase 2 (`dbLoadStrict`). |
| S6 | Info | The Firebase web config in `src/firebase.js` is **not a secret** (it is designed to be public). It should still be restricted to the TalkScape domains in Google Cloud Console → APIs & Services → Credentials (HTTP referrers). |

**Update (S1–S4 addressed in code; they take effect once the cutover in `docs/SECURITY.md` is carried out):**
- Firebase Authentication now handles every login.
- Roles live in `/roles/{uid}` and can only be written from the Console.
- Per-owner data paths are enforced by `database.rules.json`, and those rules are covered by emulator tests.
- Writes go per key, never to the whole root.
- `VITE_TEACHER_PASS` and `teacherPass` are gone.

The original plan had this as Phase 4; it was brought forward.

## 4. Other bugs and limitations found
- ~~**Learners never see teacher-edited content.**~~ Fixed: learners now receive `content/` (edited activities and journey weeks). `studentDbSlice()` drops the global keys `acts_*` and `jBase_*`, so edited activities and journey-base overrides only appear in the teacher's preview, not for logged-in learners. (Not changed yet: the fix should ship with the Phase 3 data-layer work so it can be tested together.)
- `cjrn_<id>` is written when a course student is created but never read (`CourseApp` uses `student.jid`/`jids`). It is harmless.
- `dbSave()` swallows errors, so the landing sign-up can show "Cadastro recebido!" even when the save failed.
- ~~Renata's photo on the landing page is hot-linked from `i.imgur.com`. It does not work offline, and it fails wherever imgur is blocked.~~ Fixed: it is bundled as `src/assets/renata.jpg` (720×960, no metadata) and precached by the service worker.
- Responsiveness: each screen handles its own layout with `useIsMobile()`. The learner area uses a top tab bar that scrolls sideways on mobile; there is no bottom navigation yet.
- Bundle: one 1.5 MB JS file before Phase 2 (activities alone are 650 KB).

## 5. Migration plan

**Guiding decision: stay on Realtime Database.** All data, the offline queueing and the realtime teacher↔learner updates already run on RTDB, and RTDB rules can enforce per-user access. Moving to Firestore would mean rewriting every read and write for no learning-related benefit. Revisit it only if querying needs outgrow RTDB.

| Phase | Scope |
|---|---|
| 1 ✅ | This audit |
| 2 ✅ | PWA foundation (see `docs/PWA.md`) |
| 3 | **Routes and layouts.** Add React Router. Map the current views to URLs (`/`, `/entrar`, `/cadastro`, `/curso/entrar`, `/app/...`, `/professora/...`) with redirects so nothing breaks. Public and private layouts; bottom navigation on mobile and a sidebar on desktop. Move the data layer into a hook or context, and switch to per-key `update()` writes instead of whole-root `set()` (fixes S4). Fix the missing `acts_`/`jBase_` keys in the learner slice. |
| 4 | **Firebase Authentication migration** (fixes S1–S3). (a) Import existing learners with `firebase auth:import --hash-algo=SHA256 --rounds=1`, so learners keep their passwords. Plain-text legacy passwords can be hashed during the export. (b) Move the data to per-user paths: `/users/{uid}/...`, `/roles/{uid}` (`learner`/`teacher`/`admin`), `/enrollments/{uid}` (`active`, plan, journeys), `/content/...`. (c) Write rules so learners only read and write their own path, while only teacher/admin can read others, change roles or enrollment, and edit content. (d) Teacher signs in with her own account, which removes the shared password. (e) Migrate with a one-off Admin SDK script, keeping a full JSON backup first. Learner home page, My Journeys, My Materials and Profile are built on the new layouts. Notebook and Community appear only as clearly labelled "coming soon" sections, with no fake features. |
| 5 | Teacher dashboard restructure on the new routes and roles, split into modules (students, enrollments, assignments, progress, materials, permissions, content). |
| 6 | End-to-end tests (Playwright) for login, protected routes, journey progress, offline/install; rules unit tests with the Firebase emulator. |

## 6. Technical risks
1. **Data migration (Phase 4)** is the riskiest step: a single shared JSON blob becomes per-user paths. Mitigation: export a backup first, run a dry-run script against the emulator, and switch over in a maintenance window.
2. **Concurrent overwrites** keep happening until S4 is fixed in Phase 3.
3. **Offline writes** are queued in memory by the RTDB SDK and are lost if the app is closed before the connection returns. The app tells the user this in plain words. Durable offline writes would need a local outbox, which is deferred.
4. **iOS** has no install prompt and limited service-worker storage (the cache can be evicted). We show manual instructions, and the app always works as a normal website.
5. There are no automated tests yet, so each phase is verified with Playwright scripts and manual checks.
