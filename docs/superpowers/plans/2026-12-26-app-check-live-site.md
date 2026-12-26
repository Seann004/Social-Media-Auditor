# App check works from the live website alone: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An app check on the live site keeps going when one test account's pages can't load, and an auditor can sign a test account in once through the website, saving that sign-in for later runs.

**Architecture:** Fix 1 changes `runCheck` (appCheck.ts) so that two unreadable pages set the current account aside through the session pool, instead of stopping the item. Fix 2 adds a sign-in window: a one-account session pool opened by new routes, shown in the website with the existing live picture and input code, and closed with or without saving the sign-in.

**Tech Stack:** Node/Express + Playwright + Zod (backend), React + Vite + Tailwind (frontend), Vitest.

**Spec:** C:\Users\den51\.claude\plans\jiggly-strolling-popcorn-of-666f866c-0539-44ef-a8ea-3aaa9fce3e98.md (approved plain plan)

## Global Constraints
- No app names in app-check source (guard `tests/unit/.../noAppNames.test.ts`).
- SafetyAudit never types a password or solves a code or puzzle in the sign-in window; only the user's own clicks and keys reach the page.
- Typed text is never logged; only the input kind.
- Only one browser session per project at a time: no sign-in window while a run is active, and no run start while a window is open.
- The light design only, using the existing Tailwind classes (the app has no dark mode); responsive down to phone width.

## Review Focus
- A sign-in window left open (tab closed): the 10-minute idle close ends the browser without saving. Test it with a short idle limit.
- Done pressed while the page is still on the login screen: the cookies saved are whatever the app set. That is harmless, and the next run just signs in itself. Test that Done always closes.
- A run started while a window is open: refused with 409. Test it.
- A click outside the picture size: 400, as on the live routes. Test it.
- Fix 1 with a single account: it still stops with the old line. Test it.

---

### Task 1: set aside an account whose pages can't be read (fix 1)

**Files:** Modify `backend/src/features/evidence/appCheck.ts` (`readView`, main loop at the stop check), `backend/src/features/evidence/config.ts` (`APP_ACTION_TIMEOUT_MS` 15_000 → 30_000). Test `backend/tests/unit/features/evidence/appCheck.test.ts` (the "a page that cannot be read" describe).

**Interfaces:** Produces the const `PAGES_UNREADABLE_REASON = 'its pages could not be loaded on this server'`.

- [ ] Tests (red). Two accounts (teen and adult). The teen's `read` always rejects after sign-in:
  - (a) the step after the second failed read is `Failed: read the page. Teen 15 can't be used in this run: its pages could not be loaded on this server.`, with outcome `failed`;
  - (b) `pool.stateOf('acc-teen').unusable` equals the reason;
  - (c) the next scripted action, a switch to Adult, is done; the check finishes with `stop` null;
  - (d) a later switch to Teen 15 is refused with the unusable reason;
  - (e) with the adult already unusable, the old behaviour stays: stop `error` and the PAGE_UNREADABLE line.
  - Update the existing "two failed reads" test to case (e).
- [ ] Run: `npx vitest run tests/unit/features/evidence/appCheck.test.ts -t "cannot be read"`. Expect FAIL.
- [ ] Implement: count unreadable reads per account (a ReadonlyMap). At 2, call `pool.markUnusable` and record the failed step with `unusableReason`. Then set `account` and `view` to null and continue, if `input.accounts` has another account whose `pool.stateOf(id).unusable === null`; otherwise stop with the old line.
- [ ] Run the tests again. Expect PASS. Then run all of `appCheck*.test.ts`, `appRunner*.test.ts` and `appAgent.test.ts`.
- [ ] Commit: `fix: set aside a test account whose pages can't be loaded, and carry on`.

### Task 2: sign-in window backend (fix 2)

**Files:**
- Create `backend/src/features/evidence/appSignInLive.ts` (the register) and `backend/src/features/evidence/appSignInRoutes.ts` (the routes; mounted from where `appRoutes` is mounted).
- Modify `supabaseAppRepository.ts` and `memoryRepository` equivalents (`hasSavedSignIn` on the account view), and `toTestAccountView`.
- Tests:
  - `backend/tests/unit/features/evidence/appSignInLive.test.ts`, against the fake practice app (`startAppWorld`);
  - `backend/tests/unit/features/evidence/appSignInRoutes.test.ts`, with routesTestKit and the in-memory repository.

**Interfaces:**
- `openSignInWindow({ projectId, account, source, browser, baseGuard, secretKey, signIns, idleMs? }): Promise<SignInWindow>`
- `SignInWindow = { id, projectId, accountId, picture(): Promise<LivePicture|null>, input(i: LiveInput): Promise<void>, done(): Promise<void>, cancel(): Promise<void> }`
- `signInWindowOf(id)`, `windowOfProject(projectId)`
- The window wraps `createSessionPool` with one account. Its `signIns.save` is passed through only after `done()`.
- Routes, under `/projects/:id/test-accounts/:accountId/sign-in`:
  - `POST` opens a window and returns `{ windowId }`. It answers 409 if a run is active or a window is already open, and 503 without a key;
  - `GET /:windowId/picture` returns a jpeg or 204;
  - `POST /:windowId/click`, `/keys` and `/drag` reuse the live bodies and `insidePage`;
  - `POST /:windowId/done` and `DELETE /:windowId`.
- `startAppRun` answers 409 while a window is open on the project.

- [ ] Tests (red), each with a named case:
  - open shows the practice app's login page picture;
  - click and keys reach the page (sign in as the teen through the inputs);
  - done saves the cookies, and a fresh pool's session for that account then opens signed in;
  - cancel saves nothing;
  - the idle close at 50 ms saves nothing;
  - a second open answers 409;
  - open during an active run answers 409;
  - a run start during an open window answers 409;
  - an outside click answers 400;
  - another project's window answers 404;
  - a member without the project answers 403;
  - `hasSavedSignIn` is true after done.
- [ ] Implement the register, then the routes.
- [ ] Run the new tests, `appRoutes*.test.ts` and the type check.
- [ ] Commit: `feat: sign a test account in through SafetyAudit's own browser`.

### Task 3: sign-in window frontend (fix 2)

**Files:**
- Create `frontend/src/features/evidence/components/SignInWindow.tsx` and `frontend/src/features/evidence/useSignInWindow.ts`.
- Move `LivePictureView` out of `LiveRunView.tsx` into `components/LivePicture.tsx`.
- Modify `AccountRow.tsx` (the Sign in button and the "Sign-in saved" chip), `AppSetup.tsx` (opens the window), and `api.ts` and `types.ts`.
- Tests:
  - `frontend/tests/unit/features/evidence/SignInWindow.test.tsx`;
  - the AccountRow and LiveRunView tests, updated.

- [ ] UI layout confirmed with the user first (frontend-design).
- [ ] Tests (red):
  - the button opens the window;
  - the picture shows;
  - a click sends the input;
  - Done calls done and shows "Sign-in saved";
  - Cancel closes;
  - the 409 message is shown;
  - the button is disabled while a run is active;
  - LiveRunView still works after the move.
- [ ] Implement, then run the touched tests and `tsc`.
- [ ] Commit: `feat: Sign in button on test accounts opens the sign-in window`.

### Task 4: checks
- [ ] code-review on the diff.
- [ ] Browser check on the local copy with the practice app: sign in through the window, then run 1 item (Groq, free).
- [ ] Push only with the user's yes. Then measure on the live site: the Instagram teen signs in through the window, and the same 6 items are rerun (paid, with the user's yes).
