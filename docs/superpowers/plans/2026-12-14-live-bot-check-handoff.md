# Live hand-off at bot checks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A website app run can be watched live in the run panel, and at a bot check it waits while anyone on the project clears the check in that live picture; the run then resumes by itself.

**Architecture:** An in-memory live-run register (one server process runs the runs) holds each running app run's current page and wait state. `runCheck`'s existing wait is turned on for every mode and reports to the register; while waiting, the run's sessions also accept frames from a fixed list of bot-check providers. New routes serve the live state and picture and replay a person's click, keys and drag; a new run-panel view polls them.

**Tech Stack:** TypeScript, Express + zod + supertest, Playwright (CDP), Vitest; React + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-14-live-bot-check-handoff-design.md`; approved plain-language plan `C:\Users\den51\.claude\plans\jiggly-strolling-popcorn-of-666f866c-0539-44ef-a8ea-3aaa9fce3e98.md`.

## Global Constraints

- SafetyAudit never solves, guesses or pre-fills a check; no solving service; no hiding automation.
- Typed live input is never stored, logged, put in a step line, or sent to the AI.
- Live pictures are never stored. Password/secret fields are painted over; full masking (`withMasks` with scripts off) when a password field is visible.
- Access: `onProject(BOTH)` (head auditor and auditor of the project). Input routes refused unless the run waits at a check.
- Wait: `APP_BLOCK_WAIT_MS` = 300 000, `APP_BLOCK_POLL_MS` = 2 000 (unchanged).
- No app names in `src/features/evidence` (existing guard test). No database change.
- Tests: fake social app and fake pages on this machine only; no Claude key, no real apps.
- Frontend: existing slate/blue drawer styling, no dark mode in this frontend, responsive (picture scales to the panel width).

## Review Focus

1. A request for a run id of **another project** (or a finished run): refused with 404, never a picture. → Task 5 test.
2. An input sent **just after the check cleared** (wait ended): refused with 409, page untouched. → Task 5 test.
3. A drag path that is **huge or out of the page** (10 000 points, negative or beyond-size coordinates): refused with 400 before touching the page. → Task 5 test.
4. A provider-looking address on **another host** (`https://evil.test/recaptcha/`, `https://hcaptcha.com.evil.test/`): refused even while waiting. → Task 3 test.
5. The run **stops or times out while waiting**: the register entry is removed and the provider allowance is off. → Task 6 test.

---

### Task 1: The live-run register

**Files:**
- Create: `backend/src/features/evidence/liveRun.ts`
- Test: `backend/tests/unit/features/evidence/liveRun.test.ts`

**Interfaces:**
- Produces:
  - `interface LiveSessionHandle { page(): Page | null; livePicture(): Promise<LivePicture | null> }` and `interface LivePicture { jpeg: Buffer; width: number; height: number }`
  - `registerLiveRun(input: { runId: string; projectId: string; session: () => LiveSessionHandle | null; allowProviders: (on: boolean) => void }): void`
  - `liveRunOf(runId: string): LiveRun | null` where `LiveRun = { runId; projectId; session(): LiveSessionHandle | null; wait: LiveWait | null }`, `LiveWait = { reason: string; endsAt: number; watched: boolean; touched: boolean }`
  - `startWait(runId: string, reason: string, maxMs: number, now?: number): void` (calls `allowProviders(true)`)
  - `endWait(runId: string): { watched: boolean; touched: boolean } | null` (calls `allowProviders(false)`; an unwatched end turns later waits off)
  - `noteWatched(runId: string): void`, `noteInput(runId: string): void`
  - `mayWait(runId: string): boolean` (true for an unregistered run)
  - `liveState(runId: string, now?: number): { waiting: { reason: string; secondsLeft: number } | null }`
  - `removeLiveRun(runId: string): void` (calls `allowProviders(false)`), `resetLiveRuns(): void` (tests)

- [ ] **Step 1: Write the failing tests** (`describe('live-run register')`):
  - `registers a run and finds it; an unknown run is null`
  - `startWait turns the provider allowance on and endWait turns it off` (spy `allowProviders`: `[true, false]`)
  - `liveState reports the reason and the whole seconds left` (start at `now=0`, max 300 000 → at `now=61_500` `secondsLeft === 238`)
  - `endWait reports watched and touched` (noteWatched + noteInput → `{ watched: true, touched: true }`)
  - `an unwatched wait turns later waits off; a watched one does not` (`mayWait` false / true after `endWait`)
  - `mayWait is true for a run that is not registered`
  - `removeLiveRun forgets the run and turns the allowance off`
- [ ] **Step 2: Run** `npx vitest run tests/unit/features/evidence/liveRun.test.ts` — FAIL (module missing).
- [ ] **Step 3: Implement** `liveRun.ts`: a module-level `Map<string, …>`; `noteWatched`/`noteInput` do nothing without an open wait.
- [ ] **Step 4: Run** the same — PASS.
- [ ] **Step 5: Commit** `feat: live-run register for runs that can be watched and wait at a bot check`

### Task 2: Waiting in website runs (clearable checks, unwatched rule, wording)

**Files:**
- Modify: `backend/src/features/evidence/appSafetyBlock.ts` (add `isClearableBlock`), `appCheck.ts` (`waitOutBlock`, `waitForBlockToClear`, `waitingDetail`, `BLOCK_CLEARED`), `appRunner.ts` (`blockWaitSetting`)
- Modify: `backend/tests/fixtures/socialApp.ts` (add `GET /locked`: title "Account locked", body "We have locked your account." with long text)
- Test: `backend/tests/unit/features/evidence/appCheck.blockWait.test.ts`, `appRunner.blockWait.test.ts`, `backend/tests/security/features/evidence/appSafety.block.test.ts`

**Interfaces:**
- Consumes: Task 1 (`startWait`, `endWait`, `mayWait`, `liveRunOf`).
- Produces: `isClearableBlock(reason: string): boolean` (false only for `'The page reports suspicious activity or a locked account.'`); `CheckDeps['blockWait']` becomes `{ maxMs: number; pollMs: number; where: 'own_chrome' | 'live_view' }`; `blockWaitSetting()` always returns `{ maxMs: APP_BLOCK_WAIT_MS, pollMs: APP_BLOCK_POLL_MS, where: isOwnChrome() ? 'own_chrome' : 'live_view' }`.
- Copy (exact): live-view waiting step: `Waiting for you: ${block} Clear it in the live view in SafetyAudit's run panel; the check waits up to ${waitWords(maxMs)}, then carries on or stops.` Cleared by input: `A bot check showed; a person on the project cleared it in the live view, and the check carried on.` (otherwise the existing `BLOCK_CLEARED`).

- [ ] **Step 1: Write the failing tests:**
  - security: `isClearableBlock` true for the human-check, captcha, identity and 2-factor reasons; false for the locked-account reason.
  - runner: `blockWaitSetting` → `where: 'live_view'` without own Chrome (replaces "does not wait otherwise"); `'own_chrome'` with it.
  - check (`kitAt('/locked')`, WAIT): `stops at once on a locked-account page, without waiting` (blocked, elapsed < 1 000 ms).
  - check (`/checking`, WAIT with `where: 'live_view'`): the waiting line contains `Clear it in the live view` and not `audit Chrome window`.
  - check (`/checking`, a registered live run whose wait is noted touched via a timer calling `noteInput` before it clears): the line contains `a person on the project cleared it`.
  - check (`/checking-forever` then `/checking-forever` again in a second `runCheck` of the same registered run, nobody watching, maxMs 500): the second check stops at once (no second waiting line).
- [ ] **Step 2: Run** those files — FAIL as expected.
- [ ] **Step 3: Implement.** In `waitOutBlock`: return without waiting when `!isClearableBlock(block) || !mayWait(runId)`; call `startWait` before polling and `endWait` after (in `finally`); choose wording from `where` and the `touched` result. The live account is wired in Task 6, not here.
- [ ] **Step 4: Run** those files, then `npx vitest run tests/unit/features/evidence/appCheck` — PASS.
- [ ] **Step 5: Commit** `feat: website runs wait at a clearable bot check; locked accounts stop at once; an unwatched wait turns later waits off`

### Task 3: Bot-check providers may load while waiting

**Files:**
- Modify: `backend/src/features/evidence/appSafetyWords.ts` (add `CAPTCHA_PROVIDERS`), `appGuard.ts` (add `isCaptchaProviderUrl`, `createWaitingGuard`), `appSession.ts` (pool uses the waiting guard; add `allowCaptchaProviders(on: boolean): void` to `AppSessionPool`)
- Test: `backend/tests/security/features/evidence/appGuard.providers.test.ts`, `appSession` test for the pool switch

**Interfaces:**
- Produces:
  - `CAPTCHA_PROVIDERS: readonly { host: string; pathPrefix?: string }[]` with exactly: `www.google.com /recaptcha/`, `www.recaptcha.net /recaptcha/`, `www.gstatic.com /recaptcha/`, `hcaptcha.com`, `challenges.cloudflare.com`, `arkoselabs.com`, `funcaptcha.com`, `geetest.com`, `captcha-delivery.com`, `awswaf.com`, `perimeterx.net`, `px-cdn.net`, `px-cloud.net`, `fbsbx.com /captcha/`. A host entry without a path matches the host and its subdomains; with a path, the exact host and that path prefix. https only.
  - `isCaptchaProviderUrl(url: string): boolean`
  - `createWaitingGuard(appGuard: UrlGuard, base: UrlGuard): UrlGuard & { setProvidersAllowed(on: boolean): void }` — while on, a provider url answers `base.check(url)`; anything else answers `appGuard.check(url)`.
- [ ] **Step 1: Failing tests:** provider matching (each listed host allowed; `https://evil.test/recaptcha/`, `https://hcaptcha.com.evil.test/`, `http://hcaptcha.com/`, `https://www.google.com/search` refused); waiting guard refuses a provider while off, allows while on, refuses again after off; a provider url still goes through `base` (a base guard that refuses → refused); the pool's `allowCaptchaProviders` flips the guard every session uses.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** with `new URL()` host/path checks (no regex on the whole url).
- [ ] **Step 4: Run** `npx vitest run tests/security/features/evidence` — PASS.
- [ ] **Step 5: Commit** `feat: while a run waits at a bot check, pages from known bot-check providers may load`

### Task 4: The live picture and replaying a person's input on the page

**Files:**
- Create: `backend/src/features/evidence/appLiveInput.ts`
- Modify: `appRead.ts` (`withMasks` gains `options?: { keepScripts?: boolean }`), `appSession.ts` (`AppSession.livePicture(): Promise<LivePicture | null>`)
- Modify: `backend/tests/fixtures/socialApp.ts` (add `GET /puzzle`: title "Security check", text "Drag the slider to fit the puzzle", a 300 px track whose knob follows pointer drags and, when released beyond 250 px, replaces the body with the Feed page; and `GET /code-check`: "Verify it's you", a code field and a Submit button that shows the Feed when the code is `123456`)
- Test: `backend/tests/unit/features/evidence/appLiveInput.test.ts`

**Interfaces:**
- Produces:
  - `type LiveKey = 'Enter' | 'Backspace' | 'Tab' | 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown'`
  - `liveClick(page: Page, x: number, y: number): Promise<void>`
  - `liveKeys(page: Page, input: { text?: string; key?: LiveKey }): Promise<void>`
  - `liveDrag(page: Page, path: readonly { x: number; y: number; t: number }[]): Promise<void>` (mouse down at the first point, moves waiting until each point's `t` ms after the press, up at the last)
  - `LIVE_DRAG_MAX_POINTS = 400`, `LIVE_DRAG_MAX_MS = 10_000`, `LIVE_TEXT_MAX = 64` in `config.ts`
  - `AppSession.livePicture()` returns the masked JPEG and `page.viewportSize()`; full masking when `page.locator('input[type=password]:visible').count() > 0`, else `withMasks(..., { keepScripts: true })`.
- [ ] **Step 1: Failing tests** (real browser, fake app): `a drag along the slider clears the puzzle` (page title becomes Feed); `a click and typed code clear the code check`; `the picture is a JPEG of the page size`; `a typed password is black in the live picture` (pixel check like the existing masking test); `the puzzle's slider still works after a light-masked picture` (picture, then drag → Feed).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** with `page.mouse` and `page.keyboard`.
- [ ] **Step 4: Run** the file plus `tests/unit/features/evidence/appRead.test.ts` — PASS.
- [ ] **Step 5: Commit** `feat: live picture of a run's page and replay of a person's click, keys and drag`

### Task 5: Live routes

**Files:**
- Modify: `backend/src/features/evidence/appRoutes.ts` (mount routes inside `createAppRouter`)
- Test: `backend/tests/integration/features/evidence/appRoutes.live.test.ts`

**Interfaces:**
- Consumes: Task 1 register, Task 4 functions.
- Routes (all `...common, onProject(BOTH)`; 404 when the run is not in the register or belongs to another project):
  - `GET /projects/:id/app-runs/:runId/live` → `{ waiting: { reason, secondsLeft } | null }`; calls `noteWatched`.
  - `GET /projects/:id/app-runs/:runId/live/picture` → `image/jpeg` with headers `X-Page-Width`, `X-Page-Height`, `Cache-Control: no-store`; 204 when no page yet.
  - `POST .../live/click` `{ x, y }`, `.../live/keys` `{ text? , key? }` (exactly one), `.../live/drag` `{ path }` → 204; 409 `{ error: 'The run is not waiting at a check.' }` when no open wait; 400 for invalid bodies (zod: numbers finite, 0 ≤ x ≤ width, 0 ≤ y ≤ height, path 2…`LIVE_DRAG_MAX_POINTS` points, `t` rising and ≤ `LIVE_DRAG_MAX_MS`, text ≤ `LIVE_TEXT_MAX`); each accepted input calls `noteInput`; inputs run one at a time per run (a per-run promise chain).
- [ ] **Step 1: Failing tests** (supertest with `makeWorld`, a registered fake run whose session is a real page on `/puzzle`): auditor and head auditor get state and picture; a user of another project gets 404; unknown run 404; input while not waiting 409 and page unchanged; invalid click (x beyond width), 10 000-point drag, two-field keys body → 400; state while waiting marks watched; a valid drag while waiting → 204 and the page shows Feed; typed text never appears in `console.error`/`console.log` spies.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the file and `tests/integration/features/evidence/appRoutes.test.ts` — PASS.
- [ ] **Step 5: Commit** `feat: live routes to watch a running app check and clear a bot check`

### Task 6: Wiring the runner to the register

**Files:**
- Modify: `backend/src/features/evidence/appRunner.ts` (register after `createSessionPool`: `session` reads the pool's session of the account in use, `allowProviders` → `pool.allowCaptchaProviders`; `removeLiveRun` in the same `finally` as `pool.closeAll()`), `appCheck.ts` (`CheckInput` gains `onAccount?: (accountId: string) => void`, called when `account` changes), `appSession.ts` if a lookup helper is needed
- Test: `backend/tests/integration/features/evidence/appRunner.live.test.ts`

- [ ] **Step 1: Failing tests:** during a run on `/checking` the register shows the run waiting with the reason (checked from a poll in the test), and after the run it is gone; a run stopped while waiting removes the entry and the allowance is off (spy); `liveRunOf(runId).session()?.page()` is the page of the account the AI switched to.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the file, `appRunner.integration.test.ts` and `appCheck.blockWait.test.ts` — PASS.
- [ ] **Step 5: Commit** `feat: app runs register with the live view while they run`

### Task 7: The live view in the run panel

**Files:**
- Create: `frontend/src/features/evidence/useLiveRun.ts`, `frontend/src/features/evidence/components/LiveRunView.tsx`
- Modify: `frontend/src/features/evidence/api.ts` (`getLiveState`, `getLivePicture` → `{ url: string; width: number; height: number } | null` via blob object URL, `sendLiveClick`, `sendLiveKeys`, `sendLiveDrag`), `types.ts` (`LiveState`), `components/AppRunSection.tsx` (render `LiveRunView` when `evidence.run` is an active app run)
- Test: `frontend/tests/unit/features/evidence/components/LiveRunView.test.tsx`, `frontend/tests/unit/features/evidence/useLiveRun.test.tsx`

**Interfaces:**
- `useLiveRun(projectId: string, runId: string | null): { state: LiveState | null; picture: { url: string; width: number; height: number } | null; sending: boolean; click(x, y); keys(input); drag(path) }` — polls state every 2 s, the picture every 1 000 ms (500 ms while waiting); revokes old object URLs.
- `LiveRunView({ projectId, runId })`: watch-only picture under the progress line; while waiting, the "Waiting for you" box with the reason, `m:ss left`, the picture (focusable, `role="application"`, label "Live view of the app page"), and the line `SafetyAudit never solves this itself. Clear it here and the check carries on.`; "Sending…" while an input is on its way. Points scaled by `page width / shown width`.
- [ ] **Step 1: Failing tests** (api mocked): watch-only shows the picture and no waiting box, and a click sends nothing; waiting shows the reason, countdown and line; a click while waiting calls `sendLiveClick` with points scaled from a 300 px shown width to a 1 200 px page (×4); a drag sends the recorded path on pointer up with rising `t`; typing "12" then Enter sends keys; the box closes when state goes back to not waiting; nothing renders for a pages run.
- [ ] **Step 2: Run** `npx vitest run tests/unit/features/evidence` in `frontend` — FAIL.
- [ ] **Step 3: Implement** with the drawer's existing slate/blue classes; the picture `w-full h-auto`.
- [ ] **Step 4: Run** the frontend suite and `npx tsc --noEmit` — PASS.
- [ ] **Step 5: Commit** `feat: watch a running app check live and clear a bot check in the run panel`

### Afterwards

- Full backend and frontend suites, type checks, no-app-names guard; review the diff (`code-review`).
- Browser check on the local website with the fake social app (start a run that meets `/puzzle`, watch, clear it by dragging; a second run left unattended ends blocked), with screenshots.
- A real-app website run only with the user's separate yes.
