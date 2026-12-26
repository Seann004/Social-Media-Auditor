# Connect once, and survive restarts (Parts 1 and 2): Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** A test account is signed in once, by hand, on the website; SafetyAudit proves it is signed in, keeps it, types its
password at most once a day, shares it with the same head auditor's other projects on that platform, and a server restart no longer
breaks another server's runs.

**Architecture:** New pure and small modules (`appConnection`, `appSharedSetup`, `evidenceNotices`, `runResume`) sit beside the
existing session pool, sign-in window, check loop and routes, which call them. State that must outlive a process is in the database;
every claim on it is a compare-and-set.

**Tech Stack:** Express 4 + TypeScript (ESM), Playwright 1.64, Zod, Vitest, Supabase; React 18 + Vite + Tailwind, Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-27-connect-once-auto-audit-design.md`

**Test plan:** `docs/superpowers/plans/2026-12-27-auto-audit-test-plan.md`, approved 27 Dec 2026. Every case in it gets a test.

## Global Constraints

- No file under `backend/src/features/evidence` names a real app (`noAppNames.test.ts`).
- SafetyAudit never solves a bot check, never hides automation, never types into the sign-in window by itself.
- No password, code, login name, cookie or saved sign-in in a log, an error, a notice or an API answer. Failures log `err.name` only.
- Tests use the practice app (`tests/fixtures/socialApp.ts`), memory repositories and fakes. No network, no paid AI, no real database.
- Objects and maps are replaced, never changed in place. Files stay under 800 lines (`appCheck.ts` is over already: add calls, not logic).
- Migration `017_auto_audit.sql` is additive, safe to run twice, and the code now on the live site keeps working after it.
- Run only the touched tests per task: `npx vitest run <file>` in `backend` or `frontend`, then `npx tsc --noEmit`.
- Commit after each task: `<type>: <description>`, no attribution lines. Never push.

## Review Focus

1. **Done pressed too early** (nobody signed in, or still on the code page): the window stays open and says so; nothing is saved or marked. (Task 6)
2. **The app's page is blank or doesn't load on the server:** "couldn't check", never "Connected" and never "signed out". (Task 3)
3. **A slow sign-in:** the form is still there for a few seconds after the click, then goes. That isn't a refusal. (Task 5)
4. **A sign-in saved before this change** (a plain cookie array) still opens the account signed in after the deploy. (Task 2)
5. **A signed-in page with "Login activity" or a cookie banner** still counts as signed in. (Task 3)
6. **An account signed out in the middle of a long run** can be reconnected without stopping the run. (Task 6)

## Files

| File | Responsibility |
|---|---|
| `backend/supabase/migrations/017_auto_audit.sql` (new) | Every column and constraint of the design's table |
| `…/evidence/appConnection.ts` (new) | Is the account signed in; recording it; the once-a-day password gate |
| `…/evidence/appConnectionCheck.ts` (new) | `confirmSignedIn`: the two fresh sessions (needs a browser, so apart from the pure rules) |
| `…/evidence/appSharedSetup.ts` (new) | Which accounts a project uses |
| `…/evidence/evidenceNotices.ts` (new) | What people are told |
| `…/evidence/runResume.ts` (new) | Server name, signs of life, the keeper |
| `…/evidence/appConnectRoutes.ts` (new) | The sign-in window's routes, moved out of `appRoutes.ts` (690 lines) with the new check route |
| `…/notifications/appUrl.ts` (new) | `appUrlOf`, moved from guideline tracking |

`…` is `backend/src/features`.

---

### Task 1: Migration 017 and the account's connection fields

**Files:** Create `backend/supabase/migrations/017_auto_audit.sql`. Modify `appTypes.ts`, `appRepository.ts`, `supabaseAppRepository.ts`,
`memoryAppRepository.ts`, `tests/fixtures/appWorld.ts` (`makeAccount`). Test: `tests/unit/migrations/017_auto_audit.test.ts`,
`tests/unit/features/evidence/appRepository.connection.test.ts`.

**Interfaces, produces:**

```ts
// appTypes.ts
export type AccountConnection = 'not_connected' | 'connected' | 'needs_reconnect'
// TestAccount gains, and TestAccountPatch may set:
connection: AccountConnection; connectionNote: string | null; connectionCheckedAt: string | null; passwordTriedAt: string | null
// AppSource gains:
sharedFromProjectId: string | null
// NewTestAccount leaves the four connection fields out; a new account starts not_connected with nulls.
// appRepository.ts
/** Writes down a password try. False when `before` is no longer the stored time: another server tried meanwhile. */
claimPasswordTry(accountId: string, before: string | null, at: string): Promise<boolean>
/** Links a project to the project holding its accounts: a row with that project's address. */
linkAppSource(projectId: string, holder: AppSource, userId: string | null): Promise<AppSource>
/** The projects linked to this one. */
listSharingProjects(holderProjectId: string): Promise<string[]>
/** Every account of these projects. */
listAccountsOfProjects(projectIds: readonly string[]): Promise<TestAccount[]>
```

`saveAppSource` sets `sharedFromProjectId` to null: an address of its own ends the link.

- [ ] **Test (red).** Migration text: every column of the design's table is there with `if not exists`; each replaced constraint is dropped `if exists` first;
  `Evidence_App_Step.itemId` and `Evidence_App_Change.itemId` have `drop not null`; origins are exactly `card, answer_button, auto_match, auto_fill`; notice kinds are the four of 016 plus
  `account_reconnect, audit_finished`; it ends with `notify pgrst, 'reload schema'`; it has no `drop table`, `delete from` or `truncate`.
- [ ] **Test (red).** Repository, run against the memory version and the Supabase version over a fake client, as `appRepository` tests do today:
  - a new account is `not_connected`, all three others null; a patch of the four fields is read back;
  - `claimPasswordTry(id, null, t1)` → true; again with `null` → false; with `t1` → true;
  - `linkAppSource` then `getAppSource(...).sharedFromProjectId` is the holder; `saveAppSource` makes it null; `listSharingProjects` lists it, then not;
  - `listAccountsOfProjects` gives every account of those projects and nobody else's.
- [ ] **Code**, then green, `npx tsc --noEmit`, commit `feat: store whether a test account is connected`.

### Task 2: Keep the whole sign-in

**Files:** Modify `appSignIn.ts`, `appSession.ts`, `config.ts` (`SIGN_IN_MAX_BYTES = 2_000_000`). Test: `appSignIn.test.ts`, `appSession.signIn.test.ts`.

**Interfaces, produces:**

```ts
// appSignIn.ts
export interface SavedOrigin { origin: string; localStorage: { name: string; value: string }[]; indexedDB?: unknown[] }
export interface SavedSignIn { cookies: SavedCookie[]; origins: SavedOrigin[] }
export interface SavedSignInStore { load(id: string): Promise<SavedSignIn | null>; save(id: string, signIn: SavedSignIn): Promise<boolean> }
export function inAppScope(signIn: SavedSignIn, appUrl: string, loginDomains: string[]): SavedSignIn   // cookies through appCookies, origins through isInAppScope
export function sealSignIn(signIn: SavedSignIn, key: Buffer, projectId: string, accountId: string): string
export function openSignIn(blob: string, key: Buffer, projectId: string, accountId: string): SavedSignIn | null
export async function takeSignIn(context: BrowserContext): Promise<SavedSignIn>     // storageState with IndexedDB, or without when that throws
export async function putSignIn(context: BrowserContext, signIn: SavedSignIn): Promise<void>
// appSession.ts
AccountRunState gains `signedIn: boolean | null`
SessionPoolOptions gains `borrowProfile?: boolean` (default true)
AppSessionPool gains
  noteSignedIn(accountId: string, signedIn: boolean): void
  signInOf(accountId: string): Promise<SavedSignIn | null>     // of the open session, in the app's scope
  saveSignIns(): Promise<void>                                 // only accounts noted signed in; skips an unchanged one; never rejects
```

`closeAll` calls `saveSignIns` before it closes. Sealed JSON is `{ v: 2, cookies, origins }`. An empty sign-in clears the stored one.

- [ ] **Tests (red):**
  - a blob holding today's plain cookie array opens as `{ cookies, origins: [] }` (build it with `encryptSecret` as the old code did);
  - v2 round trip; another key, project, account, or a sealed password → null;
  - origins outside the app and its login domains are dropped; a login domain's origin stays;
  - over 2 MB: IndexedDB goes first, then local storage; cookies stay;
  - `save` → false when the repository throws, true otherwise; nothing but the error's name is logged;
  - pool, on the practice app with the real address guard: a value in `localStorage` and one in IndexedDB set in run 1 are there in run 2's first page;
  - an account noted `signedIn: false`, or never noted, isn't saved at close; noted `true` is; `true` then `false` isn't;
  - own-Chrome mode with one account: `borrowProfile: false`, or an account that is `connected`, opens a fresh context with its saved sign-in; otherwise the profile is borrowed as today.
- [ ] Update the store fakes in `appSession.signIn.test.ts` and `appSignInLive.test.ts` to the new shapes.
- [ ] **Code**, green, commit `feat: keep a test account's whole sign-in, and only while it is signed in`.

### Task 3: Is this account signed in?

**Files:** Create `appConnection.ts`, `appConnectionCheck.ts`. Modify `config.ts` (`SECOND_LOOK_MS = 5_000`, `CONNECTION_CHECK_TIMEOUT_MS = 90_000`).
Test: `appConnection.test.ts` (pure), `appConnectionCheck.test.ts` (browser, practice app at `/start`).

**Interfaces, produces:**

```ts
// appConnection.ts
export type SignInState = 'connected' | 'signed_out' | 'unsure'
export interface SignInCheck { state: SignInState; note: string | null }
export function signInOffers(view: AppView): string[]        // lower-case names of the page's sign-in buttons and links
export function showsSignInForm(view: AppView): boolean      // a password field with a sign-in control, or on a login path
export function looksSignedIn(visitor: AppView, account: AppView): SignInCheck
// appConnectionCheck.ts
export interface ConfirmInput { browser: Browser; baseGuard: UrlGuard; app: AppSource; account: TestAccount; secretKey: Buffer; signIn: SavedSignIn; secondLookMs?: number; timeoutMs?: number }
export async function confirmSignedIn(input: ConfirmInput): Promise<SignInCheck & { signIn: SavedSignIn | null }>   // never throws
```

A sign-in offer is a control with role button or link whose whole name matches `/^(log|sign) ?in(?: (?:to|with|or|now|here)\b.*)?$/i`.

- [ ] **Tests (red), pure:** visitor offers "Log in", account doesn't → `connected`, note null. Account has a password field → `signed_out`. Account shows the visitor's
  "Log in" → `signed_out`. Account's page has a link "Login activity" → still `connected`. Account's page is a bot check or a code page → `unsure` with `detectBlock`'s sentence.
  Account's page has no text and no controls → `unsure`, "The app's page was empty." Visitor's page offers no sign-in → `unsure`, "This app shows visitors no log-in, so SafetyAudit can't tell."
  `showsSignInForm` is false on a "Change password" page.
- [ ] **Tests (red), browser:** signed-in state → `connected`, and `signIn` holds the `sid` cookie; an expired one (`expireSessions`) → `signed_out`; `{ cookies: [], origins: [] }` → `signed_out`;
  a page that never answers → `unsure`, "The app's page didn't load on this server."; a "Log in" button that goes away within the second look → `connected`; the visitor's session isn't opened when the
  account's page already shows the form (count the app's requests); both contexts are closed afterwards.
- [ ] **Code**, green, commit `feat: check whether a test account is really signed in`.

### Task 4: Record it, and tell the head auditor

**Files:** Create `evidenceNotices.ts`, `notifications/appUrl.ts`. Modify `appConnection.ts`, `auditData.ts`, `notifications/repository.ts` (`NoticeKind`), `guidelineTracking/index.ts`,
`index.ts`, `tests/fixtures/runnerWorld.ts` (`fakeAudit`), `src/features/evidence/routesTestKit.ts` (`makeAudit`). Test: `appConnection.test.ts`, `evidenceNotices.test.ts`, `auditData.test.ts`.

**Interfaces, produces:**

```ts
// auditData.ts
export interface ProjectInfo { projectId: string; title: string; platform: string; headAuditorId: string | null }
AuditData gains getProjectInfo(projectId: string): Promise<ProjectInfo | null>
AuditData gains listSiblingProjects(headAuditorId: string, platform: string): Promise<ProjectInfo[]>   // same platform name, ignoring case
// appConnection.ts
export async function recordConnection(appRepo: Pick<AppRepository, 'updateTestAccount'>, accountId: string, result: { connection: AccountConnection; note: string | null; at: string }): Promise<TestAccount>
// evidenceNotices.ts
export interface EvidenceNotices { tellReconnect(account: TestAccount, why: string, at: string): Promise<void> }
export function createEvidenceNotices(deps: { notifier: Pick<Notifier, 'notify'>; people: Pick<NotificationRepository, 'listPeople'>; audit: Pick<AuditData, 'getProjectInfo'>; appRepo: Pick<AppRepository, 'getAppSource'> }): EvidenceNotices
```

`recordConnection('connected')` sets `connectionCheckedAt`; the other two keep the last good time. None of them touches `passwordTriedAt`: only 24 hours, or a new password or login name, ends it. The notice: kind `account_reconnect`,
link `/projects/<holder project>`, event key `account_reconnect:<account>:<at>`, title "<label> needs reconnecting", body naming the app's host and the reason. It never throws.

- [ ] **Tests (red):** the three states write exactly those fields; one notice to the head auditor of the holding project and nobody else; the same `at` twice → one notice; no head auditor or a failing notifier → logged, not
  thrown; no login name in title, body or link; `listSiblingProjects` finds "instagram"/"Instagram" and only that head auditor's.
- [ ] **Code**, green, commit `feat: tell the head auditor when a test account needs a person`.

### Task 5: Type the password at most once a day

**Files:** Modify `appConnection.ts`, `appCheck.ts`, `appRunner.ts`, `runnerShared.ts` (`AppRunnerDeps`), `index.ts`, `config.ts` (`PASSWORD_TRY_EVERY_MS = 86_400_000`, `SIGN_IN_WAIT_MS = 10_000`).
Test: `appPasswordGate.test.ts`, `appCheck.passwordGate.test.ts`, `appRunner.passwordGate.test.ts`; update `appRunner.lockout.test.ts`.

**Interfaces, produces:**

```ts
// appConnection.ts
/** Why the password may not be typed now, or null. */
export function mayTypePassword(account: Pick<TestAccount, 'connection' | 'passwordTriedAt'>, now: number): string | null
export interface PasswordGate {
  /** Null: go ahead, and the try is written down. Otherwise why not, and the account is recorded as needing a person. Once granted, stays granted until an outcome. */
  mayType(accountId: string): Promise<string | null>
  signedIn(accountId: string): Promise<void>
  refused(accountId: string, why: string): Promise<void>
}
export function createPasswordGate(deps: { appRepo: AppRepository; onNeedsPerson(account: TestAccount, why: string, at: string): Promise<void>; now?: () => number }): PasswordGate
// appCheck.ts CheckDeps gains `passwordGate?: PasswordGate` and `signInWaitMs?: number` (default 0). Without a gate everything is as today.
// runnerShared.ts AppRunnerDeps gains `notices?: Pick<EvidenceNotices, 'tellReconnect'>` and `signInWaitMs?: number`.
```

Where it goes in `appCheck.ts`:

1. In `act()`, after every other refusal and right before `current.execute(action)`: a `fill_credential` asks `mayType`. A reason → `pool.markUnusable` and `refuse`.
2. After a sign-in click with the form still showing: re-read every second up to `signInWaitMs`; then today's `stillSigningIn` rule decides.
3. Outcome: form gone and no block page → `signedIn` (not in a borrowed profile, whose sign-in isn't saved), `pool.noteSignedIn(id, true)`, `pool.saveSignIns()`. Form still there or locked out → `refused` and `markUnusable`. A block page → wait for `waitOutBlock`; cleared → as signed in; not → `refused` with the block's sentence.
4. `switchAccount`'s first read notes `noteSignedIn(id, no offers and no block)`; any later read with `showsSignInForm` notes false.

In `appRunner.checkItems`, after each item: `await setup.pool.saveSignIns()`.

- [ ] **Tests (red), gate alone:** never tried → null, and `passwordTriedAt` is set before it answers; tried 23 h ago → a reason, `needs_reconnect`, one `onNeedsPerson`; 25 h ago → null; `needs_reconnect` → a reason and no second `onNeedsPerson`;
  the login name and the password of one form are one try; two gates on one account at once → exactly one null; `signedIn` → `connected`, and `mayType` again the same day → a reason and `needs_reconnect`; `refused` twice → one `onNeedsPerson`.
- [ ] **Tests (red), check loop on the practice app:** wrong password → typed once, steps say the account can't be used, the AI's own second `fill_credential` is refused; a form that goes away after 3 s (new practice-app mode `slowLoginMs`) → signed in, not refused;
  a code page nobody clears → `refused` with that sentence; cleared by a person → `signedIn`; a refused repeat of the same step claims no try.
- [ ] **Tests (red), whole run:** a check whose app signs the account out between items types the password once, then ends that account's use, and sends one notice; the next run types nothing; the sign-in saved after item 1 is still the stored one when item 2 ends signed out;
  a new password makes the account `not_connected` and allows a try again.
- [ ] **Code**, green, plus `appCheck.signIn*.test.ts`, `appRunner.*.test.ts` unchanged where no gate is given. Commit `feat: type a saved password at most once a day`.

### Task 6: Connect, Check again

**Files:** Create `appConnectRoutes.ts` (move `addSignInWindowRoutes` there). Modify `appSignInLive.ts`, `appRoutes.ts`, `appRunStart.ts`, `appViews.ts`, `index.ts` (`EVIDENCE_PATHS` gains the sign-in-window and check paths).
Test: `appSignInLive.test.ts`, `appRoutes.signInWindow.test.ts`, `appRoutes.connection.test.ts` (new), `appRunStart.test.ts`.

**Interfaces, produces:**

```ts
// appConnection.ts
/** May not be signed in or checked now. `active`: the runs still going on the holding project and on those sharing it. */
export function isAccountInUse(account: Pick<TestAccount, 'connection'>, active: readonly EvidenceRun[]): boolean      // needs_reconnect: never; otherwise any active run (the second plan tells kinds apart)
// appSignInLive.ts
SignInWindowInput gains
  confirm(signIn: SavedSignIn): Promise<SignInCheck & { signIn: SavedSignIn | null }>
  onConnected(note: string | null): Promise<void>
SignInWindow.done(opts?: { keep?: boolean }): Promise<SignInCheck>     // closes only on 'connected'; a second call while one runs gets the same promise
// appViews.ts TestAccountView gains connection, connectionNote, connectionCheckedAt; loginName: string | null
// Routes
POST /projects/:id/sign-in-windows/:windowId/done   body {} or { keep: true }  → 200 { connected: boolean; canKeep: boolean; note: string | null }
POST /projects/:id/test-accounts/:accountId/check                               → 200 { account: TestAccountView; note: string | null }
```

Exact sentences: nothing to save yet → "Nobody is signed in yet. Sign in on the picture, then press Done." Signed out → "The app still asks for a log-in. Finish signing in, then press Done." Saving failed → "The sign-in couldn't be saved. Press Done again."
Kept by hand → `connectionNote` "Confirmed by a person. SafetyAudit couldn't check it itself." No saved sign-in on check → 409 "Connect this account first." The app can't be opened → 502 "The app's page couldn't be opened on this server. Try again in a few minutes."
`canKeep` is true only for `unsure`.

- Both POST sign-in and POST check hold the project lock (409 when it is held) and refuse while a window is open or `isAccountInUse`. `startAppRun` refuses while a window is open, inside the lock; the check outside it goes away.
- The window's pool gets `borrowProfile: false`.
- An edit that changes the password or login name is refused (409) while `isAccountInUse`. Otherwise it also patches `connection: 'not_connected'`, `connectionNote: null`, `connectionCheckedAt: null`, `passwordTriedAt: null`.

- [ ] **Tests (red), window:** Done before anything → `signed_out`, window still open, nothing stored; Done on the code page → `unsure` or `signed_out`, still open; Done signed in → `connected`, stored state is the one `confirm` gave back, window closed; store fails → still open with the sentence;
  `unsure` then `{ keep: true }` → stored with the note; Done twice at once → `confirm` called once; the 10-minute idle clock doesn't close it during a check.
- [ ] **Tests (red), routes:** the replies above; the account view after Done is `connected`; check on a good sign-in → `connected` and a fresh time; on an expired one → `needs_reconnect`, one notice; on an app that doesn't load → state unchanged, note set; check or sign-in during a run → 409, but for a `needs_reconnect` account → allowed; run during a window → 409; a new password during a run → 409, a new label → saved;
  two sign-in POSTs at once → one 201, one 409; another project's account → 404; no answer holds a password, ciphertext or cookie; without the service key all new paths answer 503.
- [ ] **Code**, green, commit `feat: connect a test account, and check it again any time`.

### Task 7: Share connected accounts

**Files:** Create `appSharedSetup.ts`. Modify `appRoutes.ts` (setup, add account, delete account), `appRunStart.ts`, `appRunner.ts` (`loadAppSetup`, `checkAndJudge`), `appViews.ts`. Test: `appSharedSetup.test.ts`, `appRoutes.sharedSetup.test.ts`, `appRunner.sharedSetup.test.ts`.

**Interfaces, produces:**

```ts
export interface ProjectSetup { source: AppSource; accounts: TestAccount[]; shared: boolean }      // source.projectId is the project holding the accounts
export interface SharedSetupDeps { appRepo: AppRepository; audit: Pick<AuditData, 'getProjectInfo' | 'listSiblingProjects'> }
export async function connectedSetupFor(deps: SharedSetupDeps, projectId: string): Promise<string | null>
export async function setupProjectOf(deps: SharedSetupDeps, projectId: string): Promise<ProjectSetup | null>
export async function rememberSharedSetup(deps: Pick<SharedSetupDeps, 'appRepo'>, projectId: string, setup: ProjectSetup, userId: string): Promise<void>   // nothing for an own set-up
/** Locks the project and, when its accounts are another project's, that one too. Null when either is held. */
export async function lockSetup(deps: SharedSetupDeps & Pick<RunStartDeps, 'acquire'>, projectId: string): Promise<(() => void) | null>
// GET /projects/:id/app-setup gains
sharedFrom: { projectId: string | null; title: string | null } | null     // both null for someone who can't open that project
```

- `createSignInStore` and `decryptSecret` get the holder's project id, so a shared sign-in and password open.
- `startAppRun` uses `setupProjectOf` and then `rememberSharedSetup`. Shared accounts' views have `loginName: null`.
- Every start of an app run, a window or a check takes `lockSetup`, and asks for an open window on the project holding the accounts.
- `reassess` reads the accounts through `setupProjectOf`, so the judge is still told each one's age.
- Deleting an account also refuses while a run is active on a project from `listSharingProjects`.
- Sign-in, check, edit and delete stay on the holding project (404 elsewhere, as today).

- [ ] **Tests (red):** own accounts win over any other; a stored link wins over a newer connected project; a link to a project that changed head auditor, or lost its accounts, is ignored; no link → the most recently checked connected project; another head auditor's, another platform's, or an unconnected one → never;
  the setup answer for a shared one hides login names, and hides the title from an auditor who isn't on that project; a run on the new project signs in with the shared sign-in, saves it back to the holder, and records its steps under the new project; the link is stored by the run, not by looking; adding an own account ends the sharing; deleting the holder's account during the other project's run → 409; a check on the sharing project while the holder has a window open → 409; a re-assess on the sharing project tells the judge each account's age.
- [ ] **Code**, green, commit `feat: use an app's connected accounts in every project of the same head auditor`.

### Task 8: Runs belong to a server, and show signs of life

**Files:** Create `runResume.ts`. Modify `types.ts` (`EvidenceRun`), `repository.ts`, both repositories, `runStart.ts`, `queue.ts`, `index.ts`, `config.ts` (`BEAT_MS = 30_000`, `KEEPER_LOOK_MS = 60_000`, `SILENT_MS = 120_000`, `OTHER_SERVER_SILENT_MS = 600_000`).
Test: `runResume.test.ts`, `queue.test.ts`, `runStart.test.ts`, `repository.test.ts`, `supabaseRepository.test.ts`, `index.test.ts`.

**Interfaces, produces:**

```ts
// types.ts EvidenceRun gains
kind: 'check' | 'collect' | 'audit'; server: string | null; lastSeenAt: string | null; resumeAfter: string | null; stopRequestedAt: string | null; jobState: JobState | null
/** What a long job needs to carry on. Its shape is the job's own: see the second plan (`CollectState`, `AuditState`). */
export type JobState = Record<string, unknown>
// repository.ts
NewRun gains kind?, server?  (createRun sets lastSeenAt)
beatRuns(server: string, ids: readonly string[], at: string): Promise<{ id: string; stopRequestedAt: string | null }[]>     // marks and gives back only those still active under this server's name
listSilentRuns(server: string, silentSince: string, now: string): Promise<EvidenceRun[]>     // active, resumeAfter null or past; oldest first
claimRun(id: string, lastSeenAt: string | null, patch: RunPatch): Promise<boolean>
// markInterruptedRuns is removed
// queue.ts RunQueue gains
known(): readonly string[]; waitingCount(): number
// runResume.ts
export function serverName(env: Record<string, string | undefined>, hostname?: string): string    // 'railway:<service id>' or 'local:<hostname>'
export interface RunKeeper { start(): void; stop(): void; beat(): Promise<void>; look(): Promise<void> }
export function createRunKeeper(deps: { repo: EvidenceRepository; queue: RunQueue; server: string; onStopRequested?(runId: string): void; onLost(runId: string): void; now?: () => number; beatMs?: number; lookMs?: number }): RunKeeper
// runner.ts
export function abandonRun(runId: string): void       // the keeper's `onLost`: a run missing from beatRuns' reply was ended elsewhere. Aborts it; its next write throws RunGoneError, so the job ends without a word
// runStart.ts
export function isStale(run: EvidenceRun, now: number, server: string): boolean
RunStartDeps gains server: string; endLostAudit?(run: EvidenceRun): Promise<void>       // the second plan's; any other lost run is failed as today
```

`listSilentRuns` leaves out runs in `queue.known()` (the keeper filters). A claimed `check` becomes failed with today's "server restarted" sentence; `collect` and `audit` become `queued` and are enqueued. `isStale`: a run of this server's own name → never, its keeper deals with it;
another server's → silent for over OTHER_SERVER_SILENT_MS since the later of `lastSeenAt` and `resumeAfter`; no server name → today's age rule. A run that can't be read when its turn comes is left for the keeper (today it is failed).

- [ ] **Tests (red):** starting the module fails nothing at once; a silent `check` of this server is failed at the first look, one of another server isn't touched; a silent `audit` is queued again exactly once when two keepers look at the same moment; a run waiting in this queue is kept alive and never claimed;
  a run with `resumeAfter` tomorrow isn't claimed, and doesn't count as stale; opening the project a minute after `resumeAfter`, or before the keeper's first look at an own run silent for 11 minutes, ends neither; a run ended elsewhere while this server works on it → its job stops and writes nothing; the database silent when a run's turn comes → the run is taken up later; a run with no server name follows the age rule; starting a run sweeps another server's run silent for 11 minutes, not 9; a database error in a beat or a look is logged and the next one still happens; `stop()` leaves no timer.
- [ ] **Code**, green, commit `feat: let long runs carry on after a server restart`.

### Task 9: The website

**Before editing any screen:** `frontend-design` skill, then the look goes to the user once, as choices (approved plan, "What it will look like").

**Files:** Create `components/ConnectionChip.tsx`, `components/SharedSetupNote.tsx`. Modify `types.ts`, `api.ts` (`checkConnection`, `signInDone` returns the reply), `useSignInWindow.ts`, `components/SignInWindow.tsx`, `components/AccountRow.tsx`, `components/AppSetup.tsx`,
`components/AppRunSection.tsx` (`AppSummary`), `components/EvidencePanel.tsx`, `appState.ts`, `barStatus.ts`, `features/notifications/types.ts`, `NotificationBell.tsx`, `layouts/Topbar.tsx`. Test: the matching files under `frontend/tests/unit`.

- [ ] **Tests (red):**
  - chip: "Connected · checked 26 Dec", "Not connected", "Needs reconnect" with its reason; the button reads Connect, Check again or Reconnect to match;
  - Done shows "Checking the sign-in…", then closes on connected; otherwise the sentence shows in the window and it stays; `canKeep` shows "Keep it anyway", which asks first;
  - Check again shows its result on the row, and is off while a run works, with the reason;
  - a shared set-up shows whose accounts they are, a link when it can be opened, no login names and no edit buttons, and "Use other accounts for this project" opens the form;
  - summary "1 account connected"; the bell shows for an auditor; a reconnect notice has its own icon and leads to the project;
  - at 375 px nothing is cut off (Playwright, `appEvidence.spec.ts`).
- [ ] **Code**, green, `npx tsc --noEmit`, commit `feat: show each test account's connection and share it across projects`.

### Task 10: Through the website, then review

- [ ] Real server and website on this computer, with an in-memory stand-in database, the practice app and a stand-in AI: add an account, Done too early, sign in, Done, Check again, expire the session, Check again, reconnect, new project shares it, restart the server during a check. Screenshot each step.
- [ ] `code-review` on the diff; fix; full backend and frontend suites once; `verification-before-completion`; `completion-report`.
- [ ] Ask the user to run `017_auto_audit.sql`, then ask before pushing.
