# Save the screens, audit the checklist, fill in the answers (Parts 3 to 5): Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** One button, or a tick box on Create Project, audits a whole checklist from saved screens, visits the app only for what is
missing, carries on after a restart, stops at a set cost, and fills in the answers it can prove.

**Architecture:** Two new kinds of run, `collect` and `audit`, go through the existing queue and job runner, and reuse the existing check
loop and judge. What they need to carry on is in the run's `jobState`; a stored suggestion means its item is done. Filling in is one pure
rule and one guarded write, apart from the judging.

**Tech Stack:** as in the first plan.

**Spec:** `docs/superpowers/specs/2026-12-27-connect-once-auto-audit-design.md`

**Test plan:** `docs/superpowers/plans/2026-12-27-auto-audit-test-plan.md`, approved 27 Dec 2026. Every case in it gets a test.

**Builds on:** `docs/superpowers/plans/2026-12-27-connect-once.md` (Tasks 1 to 10): `setupProjectOf`, `mayTypePassword`, `saveSignIns`, `getProjectInfo`,
`EvidenceNotices`, `EvidenceRun.kind/server/resumeAfter/stopRequestedAt/jobState`, `createRunKeeper`, `RunQueue.waitingCount`.

## Global Constraints

- All of the first plan's constraints.
- An AI answer never replaces, edits or stays beside a person's. The guard is in the write itself, not only in a check before it.
- `collect` makes no AI call. Neither kind solves a bot check or waits for a person at one.
- A check of picked items behaves as it does after the first plan: its tests stay as they are.
- Long jobs read page summaries and cached passages, never whole stored pages (each holds a page snapshot).
- Money: `EVIDENCE_AUDIT_MAX_USD`, 15 by default; $0.0036 per 1,000 tokens.

## Review Focus

1. **An auditor answers, notes or flags an item while the audit is running:** the item is never filled in, and theirs is never changed. (Task 19)
2. **The server stops at the worst moment** (during a visit, between a decision and its answer, while the end is written): each item still ends with exactly one suggestion, no AI answer is unmarked, and what wasn't checked is still listed as not checked. (Tasks 16, 19)
3. **The app shows a bot check or its log-in on the very first page:** nothing was saved, so the audit ends with that reason and has cost nothing. (Tasks 13, 16)
4. **The project is submitted or deleted, or its accounts are removed, during an audit:** it ends at the next item, keeps its answers and shows no crash. (Task 16)
5. **An auditor is added after the audit:** they see the filled-in answers, and can keep, change or add to them. (Tasks 18, 21)

## Files

| File | Responsibility |
|---|---|
| `…/evidence/appRunSetup.ts` (new) | Opening the app for a run, one check in it, putting settings back: moved out of `appRunner.ts` (533 lines) |
| `…/evidence/appCollect.ts` (new) | The run that saves the app's screens |
| `…/evidence/appLibrary.ts`, `passageCache.ts` (new) | Reading saved screens back: which are current, which fit an item |
| `…/evidence/appAuditItem.ts` (new) | One item: from the saved screens, from a visit, or why not |
| `…/evidence/appAudit.ts` (new) | The whole audit: what comes next, sittings, limits, the end |
| `…/evidence/autoAuditStart.ts`, `autoAuditRoutes.ts` (new) | Starting, stopping, the estimate |
| `…/evidence/autoAnswers.ts` (new) | Which answers may be filled in, and filling them in |
| `backend/src/services/filledAnswers.ts` (new) | Which stored answers are the AI's, and handing one to an auditor |

`…` is `backend/src/features`.

---

## Part 3. Save the app's screens

### Task 11: One set-up for every run in the app (no change in behaviour)

**Files:** Create `appRunSetup.ts`. Modify `appRunner.ts`, `supabaseAppRepository.ts`. Test: every `appRunner.*.test.ts` as it is; `appRepository.test.ts` for the long read.

**Interfaces, produces:**

```ts
export interface CheckSetup { /* as in appRunner.ts today */ }
export interface HelpState { read: ReadonlySet<string>; pagesLeft: number }
export async function openCheckSetup(ctx: RunCtx, input: { platform: string; items: AssessItem[]; runCap: number; meter: TokenMeter }): Promise<CheckSetup>   // loads the set-up, opens the pool, registers the live view
export async function closeCheckSetup(ctx: RunCtx, setup: CheckSetup): Promise<void>      // live view away, sign-ins saved, sessions closed; never throws
export interface InAppInput {
  item: AssessItem | null; accounts?: AgentAccount[]; leftChanged: AppChange[]; help: HelpState | null
  seenScreens: string[]; sweptSettings: ReadonlySet<string>; tour: boolean; waitAtBlock: boolean
  itemTokenLimit?: number; signal?: AbortSignal; firstPosition?: number; onView?(view: AppView): void
}
export async function checkInApp(ctx: RunCtx, setup: CheckSetup, input: InAppInput): Promise<{ outcome: CheckOutcome; steps: AppStep[]; help: HelpState | null }>   // the check loop, then its help pages
export { putBack, pagesOf, helpPagesOf, seenScreenLines, memoryStepsOf, changedAccountsOf }      // moved as they are
```

- [ ] Run `npx vitest run tests/unit/features/evidence/appRunner` and note the count. Move the code. Run it again: the same count passes with no test file changed.
- [ ] **Test (red).** `listSteps` gives back all 1,250 steps of a run from a fake that serves at most 1,000 rows a read. **Code:** read in pages of `SUPABASE_READ_PAGE_SIZE`.
- [ ] Commit `refactor: share an app run's set-up between kinds of run`.

### Task 12: A check that belongs to no item, and accounts that must be signed in

**Files:** Modify `appTypes.ts`, `appSteps.ts`, `appCheck.ts`, `appConnectionCheck.ts`, `appRunSetup.ts`, both app repositories (the columns may be null since migration 017). Test: `appCheck.noItem.test.ts`, `appCheck.mustBeSignedIn.test.ts` (new), `appRepository.test.ts`.

**Interfaces, produces:** `AppStep.itemId`, `AppChange.itemId`, `StepContext.itemId`: `string | null`. `CheckInput.item: AssessItem | null`; `CheckInput` gains `firstPosition?: number` (default 1) and
`onView?(view: AppView): void` (each page read). `putBack(ctx, setup, itemId: string | null)`: null puts back every change of the run that isn't yet.

With no item, `runCheck` skips `searchPlanFor` and answers right after the tour, before the first AI call.

```ts
// CheckInput gains mustBeSignedIn?: boolean (collects and visits; a check of picked items stays as it is). appConnectionCheck.ts:
/** Called after a switch to such an account. A page with a sign-in offer gets a second look after SECOND_LOOK_MS, then `looksSignedIn` against the start page as a visitor sees it (opened once per turn, only when needed). */
export async function ensureSignedIn(input: { view: AppView; read(): Promise<AppView>; openForm(): Promise<void>; signIn(): Promise<void>; visitor(): Promise<AppView | null>; secondLookMs: number }): Promise<SignInCheck>
```

Signed out: one try with the saved password through the password gate, after a click on the "Log in" offer when no form shows. Still signed out: the gate's `refused`, `pool.markUnusable`, and no page of that account is recorded.

- [ ] **Tests (red), practice app:** the tour is walked and recorded with `itemId: null`; `decideStep` is never called and the meter stays 0; `firstPosition: 41` → the first line reads "Step 41"; a section whose opening flips a switch is recorded and put back;
  a block page gives `stoppedBy`; an item's replay and `unfinishedAppItems` leave those steps out.
- [ ] **Tests (red), signed in or not,** on a start page that shows only a "Log in" link: an expired account → the link is opened, the password typed once, the walk goes on; a refused password, or one tried today → `needs_reconnect`, one notice, no page recorded;
  a signed-in page with "Log in to another account" → signed in; the visitor's page is opened at most once, and not when no offer shows; without `mustBeSignedIn` → as today.
- [ ] **Code**, green with `appCheck.*.test.ts` unchanged. Commit `feat: walk an app's settings without a checklist item`.

### Task 13: The run that saves the screens

**Files:** Create `appCollect.ts`, `autoAuditStart.ts`. Modify `runner.ts` (kind `collect` → `executeCollect`), `runnerShared.ts`, `runStart.ts` (`runTimeoutMsOf`), `repository.ts` and both repositories, `appHelpPages.ts` (`roundPicks`), `appSession.ts`, `appRunSetup.ts`, `appConnection.ts`, `appConnectRoutes.ts`, `appRoutes.ts`, `index.ts`, `config.ts`
(`COLLECT_TIMEOUT_MS = 3_600_000`, `COLLECT_MAX_MAIN_PAGES = 15`, `COLLECT_MAX_HELP_PAGES = 60`, `COLLECT_WINDOW_HEIGHT = 2_000`, `COLLECT_MAX_TRIES = 2`, `SITTING_MS = 3_600_000`, `SHARED_SITTING_MS = 1_200_000`). Test: `appCollect.test.ts`, `appCollect.pages.test.ts` (pure), `appHelpRead.test.ts`, `repository.test.ts`, `supabaseRepository.test.ts`, `appConnection.test.ts`, `appRoutes.connection.test.ts`.

**Interfaces, produces:**

```ts
// runnerShared.ts: a long job works in turns. 'again': `runEvidenceJob` puts the run, already `queued`, at the back of the queue once its browser is closed.
export type JobEnd = 'over' | 'again'
RunnerDeps gains queue?: Pick<RunQueue, 'enqueue' | 'waitingCount'>; sittingMs?: number; now?: () => number
export function isSittingOver(ctx: RunCtx, since: number): boolean      // after SITTING_MS, or SHARED_SITTING_MS when other runs wait
// appSession.ts: SessionPoolOptions gains windowHeight?: number, and openCheckSetup's input too. Without it the window stays as it is today (1280 by 720).
/** The accounts the run may open from now on. Closes and forgets the session of each one that isn't in the list or was connected again since, so a reconnected account opens with its new sign-in. */
AppSessionPool gains renew(accounts: TestAccount[]): Promise<void>
// appCollect.ts. Account ids throughout; `notes`: why an account's walk stopped early.
export interface CollectState { walked: string[]; walking: string | null; tries: Record<string, number>; swept: string[]; helpLinks: HelpLink[]; helpRead: boolean; notes: Record<string, string> }
export function collectStateOf(run: Pick<EvidenceRun, 'jobState'>): CollectState            // unreadable → the empty state
export async function executeCollect(ctx: RunCtx): Promise<JobEnd>
export async function collectAccount(ctx: RunCtx, setup: CheckSetup, who: AgentAccount, state: CollectState, firstPosition: number): Promise<CollectState>
/** The app's own links that at least two of the pages show, in the order first seen; none already opened, out of scope, or that the sweep or the safety rules skip. */
export function mainPagesOf(views: readonly AppView[], opened: ReadonlySet<string>, app: Pick<AppSource, 'appUrl' | 'loginDomains'>, max?: number): string[]
export async function openMainPages(ctx: RunCtx, setup: CheckSetup, who: AgentAccount, urls: readonly string[], firstPosition: number): Promise<{ steps: AppStep[]; stoppedBy: string | null }>
export async function collectHelpPages(ctx: RunCtx, setup: CheckSetup, links: readonly HelpLink[], items: AssessItem[]): Promise<void>
// autoAuditStart.ts
export async function activeCollect(deps: Pick<RunStartDeps, 'repo' | 'now' | 'server'>, projectId: string): Promise<EvidenceRun | null>      // the one still going; a lost one is failed first, by `isStale`
export async function startCollect(deps: RunStartDeps, projectId: string, userId: string | null): Promise<EvidenceRun | null>      // null: one is already active
// appConnection.ts: isAccountInUse tells kinds apart. not_connected: only a `check` counts. connected: any run counts, but not one waiting for a later `resumeAfter`.
// repository.ts
listCollectRuns(projectId: string, limit: number): Promise<EvidenceRun[]>      // newest first, any status
```

- Only `connected` accounts are opened. The list is read again after each one and after the help pages, until none is left. The state is saved before and after each account; an account cut off by a restart is walked again from its start, with positions going on from the run's last step. `tries` is counted before a walk (and before the help pages): after COLLECT_MAX_TRIES the account is left with the note "Saving its screens was cut off twice."
- An account with a sign-in window open is left out until the window closes.
- A run that opens the app again after a restart first puts back every change of its own that isn't yet (`putBack(ctx, setup, null)`), opening those accounts. What can't be put back goes into the notes.
- After each account `isSittingOver` is asked. An account cut off by the run's own time limit counts as walked, with a note, so every turn finishes at least one.
- `openMainPages` goes through `checkAction` for each address, reads, and records with `recordStep`; a block page ends that account.
- Ends `completed`; `partial` with one sentence per account in `notes`; `failed` with "No screen of the app could be saved." and the notes when nothing was saved.
- `latestRun`, `latestResultRun`, `latestResultRunOfSource`, `activeRun` and `countRunsSince` leave `collect` runs out.
- With more items than half the pages left, `roundPicks` takes at most half of them in the first round, so pages behind a hub page are still reached.
- A Connect or Reconnect that ends `connected` calls `startCollect`; a failure to start it is logged and doesn't fail the Connect.
- An account can't be removed while a `collect` is active on its project or on one that shares it, as for the other runs.

- [ ] **Tests (red), pages:** a link on one page only → left out; on two → in; "Log out", "Delete account", another site's link, the page just opened → out; at most 15.
- [ ] **Tests (red), run on the practice app:** two connected accounts and one not → the two only, each with a full sweep, main pages and stored passages, every step without an item; a row 1,500 px down a long settings page is in its saved picture (1280 by 2000), and a check of picked items keeps today's window; the fakes for the AI throw if called; a bot check on the first account → its note, the second is still walked, the run is `partial`;
  a daily time limit ends only that account; a run stopped during account 2 and started again → account 1 isn't opened again, account 2 is walked in full, positions never repeat; an account connected during a walk, or during the help pages, is walked too; another run waiting after the shared turn → it goes first, then the rest is walked; the same walk cut off twice → noted, the next account is walked; nothing saved → `failed` with the reason; the project deleted meanwhile → ends without a word; a setting the walk changed is put back, also after a restart right after the change; an account that is signed out → no page saved, its last complete walk still counts;
  help pages: 100 items and 60 pages → at most 30 in the first round, at most 60 in all.
- [ ] **Tests (red), storage and routes:** the five lookups don't see a `collect` run, in both repositories; Connect → one `collect` queued; a second while it is active → none, but one after a lost one; Connect still answers when queuing fails; while the first account is walked: connecting a second one → 201, checking the first → 409, removing either → 409.
- [ ] **Code**, green, commit `feat: save an app's screens after an account is connected`.

### Task 14: Reading the saved screens back

**Files:** Create `appLibrary.ts`, `passageCache.ts`. Modify `appHelpPages.ts`, `appRoutes.ts` and `appViews.ts` (set-up answer), `config.ts` (`SCREENS_FRESH_MS = 604_800_000`). Test: `appLibrary.test.ts`, `passageCache.test.ts`, `appHelpPages.test.ts`, `appRoutes.sharedSetup.test.ts`.

**Interfaces, produces:**

```ts
// appLibrary.ts
export interface SavedWalk { accountId: string; runId: string; savedAt: string; steps: AppStep[] }
export interface SavedScreens { walks: SavedWalk[]; runIds: string[]; swept: ReadonlySet<string>; oldest: string | null; pageCount: number }
export async function savedScreensOf(deps: { repo: EvidenceRepository; appRepo: AppRepository }, projectId: string, accountIds: readonly string[]): Promise<SavedScreens>     // per account, its newest complete walk (walked, no note); without one, the newest that saved a page
export function areFresh(screens: SavedScreens, connectedIds: readonly string[], now: number): boolean      // every connected account has a walk younger than SCREENS_FRESH_MS
export function sweptSettingsFrom(runs: readonly EvidenceRun[], accountIds: readonly string[]): ReadonlySet<string>      // from `CollectState.swept`: the keys can't be rebuilt from steps
export function pickSavedScreens(item: AssessItem, steps: readonly AppStep[], passages: ReadonlyMap<string, readonly Passage[]>, max?: number): AppStep[]     // every full sweep, then up to APP_RUN_MEMORY_PAGES by `rankPages`, best last
// passageCache.ts
export function withPassageCache(repo: EvidenceRepository): EvidenceRepository       // `listPassagesOfPages` reads each page once: stored pages never change
// appHelpPages.ts
export async function helpPagesOfRuns(repo: EvidenceRepository, appRepo: AppRepository, projectId: string, runIds: readonly string[]): Promise<HelpPages | undefined>     // as loadHelpPages, from page summaries
// GET /projects/:id/app-setup gains
screens: { count: number; savedAt: string } | null; saving: boolean           // savedAt: the oldest account's
```

- [ ] **Tests (red):** two accounts with their newest walks in different runs → both; an account that needs reconnecting keeps its last walk; a walk cut short by a bot check or a restart doesn't replace the complete one before it, and is used when there is none; fresh at 6 days, not at 8, and not when one connected account has none;
  of 100 pages the one holding the item's words is picked and last, both sweeps are in, at most 60 others; the cache reads an overlapping page once and gives the same order as without it; help pages of two runs, never a step's page; the set-up answer in each state.
- [ ] **Code**, green, commit `feat: find the saved screens that fit a checklist item`.

---

## Part 4. Audit the whole checklist

### Task 15: One item

**Files:** Create `appAuditItem.ts`. Modify `appJudge.ts`, `assess.ts` (`AssessItem.evidenceSource: 'product' | 'documents' | null`; `AssessedItem.secondCheckAgreed?: boolean`), `auditData.ts`, `appBudget.ts`, `config.ts`
(`AUDIT_VISIT_TIMEOUT_MS = 600_000`, `AUDIT_VISIT_TOKENS = 35_000`). Test: `appAuditItem.test.ts`, `appJudge.test.ts`, `appBudget.test.ts`, `auditData.test.ts`.

**Interfaces, produces:**

```ts
// appJudge.ts: Judgement gains `proven: boolean`, and `store(addition?: string)` puts the addition after the AI's reason.
//   proven = yes or no, at least one quote, every quote verified, second check ran and agreed, no flag.
// appBudget.ts
export function visitTokenLimit(input: { used: number; cap: number }): number      // used + AUDIT_VISIT_TOKENS, never past cap less APP_JUDGE_TOKENS
// appAuditItem.ts
export interface AuditMemory { screens: SavedScreens; visited: AppStep[]; passages: ReadonlyMap<string, readonly Passage[]>; help: HelpPages | undefined; accounts: AgentAccount[] }
export async function answerFromSavedScreens(ctx: RunCtx, item: AssessItem, memory: AuditMemory, meter: TokenMeter, cap: number): Promise<Judgement>     // judgeRound with no steps of its own
export const isSettled = (j: Judgement): boolean        // verifiedAnswer, or "not applicable": needs no visit
export interface SetAside { accountId: string; why: string; untilTomorrow: boolean }
export async function visitForMissingEvidence(ctx: RunCtx, setup: CheckSetup, item: AssessItem, memory: AuditMemory, input: { usable: AgentAccount[]; leftChanged: AppChange[]; cap: number }): Promise<{ judgement: Judgement | null; steps: AppStep[]; setAside: SetAside[]; stop: StopReason | null }>
export function betterOf(first: Judgement | null, second: Judgement | null): Judgement | null      // a settled second, else a first with a result, else the second, else the first
export async function keepEarlierAnswer(ctx: RunCtx, judgement: Judgement, earlier: Suggestion | undefined, addition: string | null): Promise<Suggestion | null>
export function whyNotAnswered(input: { item: AssessItem; kind: ItemKind | null; connected: number; usable: number; visits: number }): string | null
```

`keepEarlierAnswer` stores a copy of the earlier suggestion (with its `originSuggestionId`) only when the new one has no result and the earlier has one with a verified quote. `whyNotAnswered`, first match:

| When | Sentence |
|---|---|
| `evidenceSource` is `documents` | This needs the provider's own records, which the app doesn't show. |
| kind `code`, confident | This shows in the app's code, not in the app. |
| kind `neither`, confident | Nothing SafetyAudit can open would show this. |
| no account was connected | No test account was connected, so this wasn't looked for in the app. |
| every account is set aside | The app stopped the test accounts before this could be looked for. |
| two visits were cut off | Two visits to look for this were cut off. |

- [ ] **Tests (red), judge:** `proven` is true only with all five conditions: one test per missing condition (a "partially", no quote, one unverified quote of two, second check off, second check failed, second check disagreeing, a default-setting flag); the addition shows after the reason.
- [ ] **Tests (red), item, on the practice app:** an answer that is on a saved screen → settled, no browser opened; a "no" needs a saved full sweep; a visit runs without the tour, opens only usable accounts that are signed in (`mustBeSignedIn`), never waits at a bot check and reports that account set aside; the daily limit sets `untilTomorrow`;
  a visit is cut off after its own time limit and its changes are put back; steps on an account whose setting was changed don't join the memory; the token limit of a visit near the cap; `betterOf` and `whyNotAnswered` as tables; an earlier verified "yes" stays when the new result is null, and is replaced by a new "no".
- [ ] **Code**, green, commit `feat: judge one item from saved screens, or look for it in the app`.

### Task 16: The whole audit

**Files:** Create `appAudit.ts`. Modify `runner.ts` (kind `audit` → `executeAudit`; `stopRun`, `endAuditNow`), `runnerShared.ts`, `runStart.ts` (`runTimeoutMsOf`), `runnerFinish.ts` (`StopReason`), `itemRun.ts` (`appPartialSummary`), `evidenceNotices.ts`, `index.ts`, `config.ts`
(`AUDIT_TIMEOUT_MS = 5_400_000` for one turn, `AUDIT_MAX_SITTINGS = 50`, `AUDIT_MAX_VISITS = 2`, `AUDIT_MAX_NEXT_DAYS = 3`, `WAIT_FOR_SCREENS_MS = 60_000`). Test: `appAudit.next.test.ts` (pure), `appAudit.test.ts`, `appAudit.restart.test.ts`, `appAudit.limits.test.ts`, `evidenceNotices.test.ts`.

**Interfaces, produces:**

```ts
// appAudit.ts
export interface AuditState {
  waiting: string[]                                                      // read, not settled, no suggestion yet; checklist order
  visits: Record<string, number>                                         // counted before a visit begins
  setAside: Record<string, { why: string; until: string | null }>        // by account id
  proven: string[]                                                       // items whose stored answer may be filled in, twins too
  nextDays: number; sittings: number
  answered: number; filled: number                                       // for the progress line
  ending: StopReason | 'done' | null                                     // set before the end's own writes, with `uncheckedItemIds`: an end cut off is finished, not judged again
}
export function auditStateOf(run: Pick<EvidenceRun, 'jobState'>): AuditState        // unreadable → the empty state
export type AuditMove = { kind: 'read' | 'visit' | 'store'; itemId: string } | { kind: 'wait'; until: string } | { kind: 'end' }
/** What comes next, from what is stored alone, so it is the same after a restart. */
export function nextMove(input: { itemIds: readonly string[]; stored: ReadonlySet<string>; state: AuditState; notVisited: ReadonlySet<string>; accounts: readonly string[]; now: number }): AuditMove
export async function executeAudit(ctx: RunCtx): Promise<JobEnd>
export async function endAudit(ctx: RunCtx, stop: StopReason | null): Promise<void>       // from what is stored: twins, fill-in, summary, notice
// runner.ts
export function stopRun(runId: string): boolean                                           // true when this server is working on it
export async function endAuditNow(run: EvidenceRun, deps: RunnerDeps, stop: 'stopped' | 'lost'): Promise<void>      // for an audit nobody is working on: claims it, then endAudit(ctx, stop)
// runnerShared.ts: RunCtx gains stopRequested(): boolean (a stop, not the time limit); AppRunnerDeps.notices gains tellAuditFinished
// StopReason gains 'stopped' | 'submitted' | 'error' | 'lost'
// repository.ts
removeSuggestion(id: string): Promise<void>
// evidenceNotices.ts
tellAuditFinished(run: EvidenceRun, outcome: { answered: number; filled: number; total: number; stoppedBy: string | null }): Promise<void>
```

`nextMove`: every item is read first, in checklist order; then waiting items are visited, those in `notVisited` and those with `AUDIT_MAX_VISITS` stored instead; no usable account → `wait` when one is only set aside until tomorrow and `nextDays` is under the limit, otherwise `store`; nothing left → `end`. Twins aren't in `itemIds`.

- First-pass judgements of waiting items stay in memory; after a restart an item that can't be visited is read once more.
- Order per item: suggestion, twins' copies, `jobState` with `proven`, fill-in, progress (`categoriesDone`, `tokensUsed`). The meter starts from the run's stored `tokensUsed`.
- Before each move: Stop, submission status, the token cap, `isSittingOver`. A turn that is over, or cut off by AUDIT_TIMEOUT_MS, ends with 'again'.
- While its project's `collect` is active the audit waits outside the queue: `queued`, `resumeAfter` WAIT_FOR_SCREENS_MS ahead, for the keeper to pick up. So it never spins, also when another server saves the screens.
- The browser is opened for the first visit of a turn, not before.
- Kinds are asked once, for waiting items only; a failure means every one of them is visited.
- Every visit's pages join the memory for the items after it. Accounts are read again before each visit (connected, not set aside, no sign-in window open) and given to `pool.renew`, so a reconnected or added one is used and a set-aside one isn't loaded any more.
- The first time a turn opens the app after a restart, it puts back what the run left changed, as in Task 13. What can't be put back is in `leftChanged` for every later visit.
- A suggestion and its quotes are two writes. At the start of a turn, the run's newest suggestion is removed and its item judged again when it says yes or no and has no quote.
- `sweepStaleRuns` ends another server's lost audit through `endAuditNow(run, deps, 'lost')` (`RunStartDeps.endLostAudit`), so its answers stay and "Audit the N left" covers the rest.
- An error in one item leaves that item not checked. An error outside the items ends the audit through `endAudit(ctx, 'error')`.
- No saved screen at all → `failed`, "No screen of the app could be saved, so nothing was audited." and the notes of the last `collect`, before any AI call and whatever the accounts' state.
- An AI limit ends it with `limit`, and the AUDIT_MAX_SITTINGS-th turn with `timeout`.

Summaries: `stopped` "Stopped; N items not checked", `submitted` "The audit was submitted, so checking ended; N items not checked", `tokens` "The limit of $15 for one audit was reached; N items not checked", `error` "Something went wrong, so checking ended; N items not checked", `lost` "The server working on it stopped answering; N items not checked".

- [ ] **Tests (red), `nextMove`:** a table of the rules above, and: running it from each stored state of a five-item audit reaches `end` with every item stored.
- [ ] **Tests (red), audit on the practice app with a stand-in AI:** six items, of which three are on saved screens, one needs documents and two need a visit → two visits, six suggestions, `completed`; twins are copied; an earlier verified answer isn't lost; a deleted item is skipped; a deleted project ends without a word;
  one item's failed AI call → only that item not checked; the kinds call fails → every waiting item is visited; submission during the audit → ends at the next item; Stop during a visit → ends within the visit, settings put back, answers kept; one notice to the starter and one to the head auditor, one if they are the same person, none to whoever stopped it, and also when the audit failed; connected accounts but no saved screen → `failed`, no AI call, no visit.
- [ ] **Tests (red), restart:** the run is cut at five points (after two reads; during a visit; after a suggestion and before `jobState`, whose answer then stays a suggestion; before the end; while the end copies earlier answers) and run again on the same storage → one suggestion per item, no stored item judged again, at most two visits per item, tokens carried on, one notice; an item only covered by a copied earlier answer stays listed as not checked; cut right after a visit changed a setting → it is put back before the next page is read; cut between a suggestion and its quotes → judged again, one suggestion.
- [ ] **Tests (red), limits:** the cap ends it, never more than one call past it; a bot check on one account → no further request of it reaches the app, the other is used, then neither, and the rest say why; the only account signed out and reconnected during the audit → used at the next visit; another server's audit silent for 11 minutes, when the project is opened → `partial` with its answers, the rest listed, one notice; a daily limit on the only account → `queued` with `resumeAfter` a day later and no AI call, going on after it, and ending with reasons the fourth time; the AUDIT_MAX_SITTINGS-th turn → `partial` with its answers, the rest listed;
  `sittingMs: 0` with another run waiting → that run goes first, and the audit ends the same; a `collect` still active, here or on another server → the audit waits a minute at a time and makes no AI call meanwhile.
- [ ] **Code**, green, commit `feat: audit a whole checklist from the saved screens`.

### Task 17: Start, stop and price

**Files:** Create `autoAuditRoutes.ts`. Modify `autoAuditStart.ts`, `runStart.ts` (`Prepared` gains `kind`), `appBudget.ts`, `views.ts`, `routes.ts`, `appRoutes.ts` (replay), `index.ts` (router, `EVIDENCE_PATHS`, keeper's `onStopRequested` → `stopRun`), `backend/.env.example`, `config.ts` (`AUDIT_MAX_USD = 15`, `USD_PER_1000_TOKENS = 0.0036`, `AUDIT_READ_USD = 0.044`, `AUDIT_VISIT_USD = 0.185`).
Test: `autoAuditStart.test.ts`, `autoAuditRoutes.test.ts`, `appBudget.test.ts`, `views.carried.test.ts`, `routes` tests.

**Interfaces, produces:**

```ts
// appBudget.ts
export function auditMaxUsd(env?: Record<string, string | undefined>): number          // 15 when missing or not a positive number
export function auditTokenCap(env?: Record<string, string | undefined>): number
export function auditEstimate(items: number, provider: AiChoice['provider'], maxUsd: number): { low: number; high: number } | null    // low rounded down, high rounded up, high at most maxUsd; null unless Claude
// autoAuditStart.ts
export async function startAudit(deps: AutoAuditDeps, projectId: string, userId: string, scope: 'all' | 'unfinished'): Promise<StartOutcome>
export async function stopAudit(deps: AutoAuditDeps, projectId: string, runId: string): Promise<{ ok: true } | { ok: false; status: 404 | 409; error: string }>
export interface AuditOffer { ready: boolean; reason: string | null; items: number; unfinished: number; estimate: { low: number; high: number } | null; limitUsd: number | null; from: string | null }
// Routes
POST /projects/:id/audits { scope?: 'all' | 'unfinished' }  → 202 { run }
POST /projects/:id/audits/:runId/stop                       → 202 {}
GET  /projects/:id/audit-offer                              → 200 AuditOffer
GET  /evidence/audit-offer?platform=&items=                 → 200 AuditOffer            // head auditors only: for a project that doesn't exist yet
// views.ts: RunView has no server, lastSeenAt, stopRequestedAt or jobState, and gains
kind: RunKind; audit: { answered: number; filled: number; waiting: number; continuesAt: string | null; stopping: boolean } | null
```

- `startAudit` goes through `createAndQueue` (lock, submission, active run, daily limit). No connected account and no saved screens → 400 "Connect a test account first." `unfinished` with nothing left → 409 "Nothing is left to audit." Screens not fresh → `startCollect` first. It remembers a shared set-up, and moves a draft project to "in progress" (`AuditData.activateProject`).
- `stopAudit` writes `stopRequestedAt` first. This server's run then ends at once (`stopRun`); another server's within 30 seconds, through its next sign of life; one that is queued, waiting for the next day or silent for SILENT_MS is ended here with `endAuditNow(…, 'stopped')`.
- `/ai-suggestions` shows a running audit's own answers over the last result's. `/evidence-runs/latest` gives no page list for an audit. Replay of an item that has no steps shows the steps its quotes point to. Re-assess of an audit → 409 "Use Audit the rest instead."

- [ ] **Tests (red):** 122 items → `{ low: 5, high: 13 }`, 3 items → `{ low: 0, high: 1 }`, the high never over the limit, null for the free AI; the limit from the environment, and from a wrong value; each refusal, and that it queues nothing; order in the queue (screens first, both when there are none and when they are too old); an unfinished audit covers exactly the last one's unchecked items still on the checklist;
  Stop in each of the four states; the offer before a project exists shows another head auditor's app never, and an auditor gets 403; no answer holds `jobState`, a server name or a login name; without the service key the new paths answer 503.
- [ ] **Code**, green, commit `feat: start, stop and price a whole audit`.

---

## Part 5. Fill in the proven answers

### Task 18: Answers held for the project

**Files:** Create `backend/src/services/filledAnswers.ts`. Modify `dbService.ts` (`fetchAuditResults`, `upsertAuditResult`, `saveAuditFindings`, `saveEvidenceImages`, `computeInterRaterReliability`), `mappingService.ts` (`fetchProjectSuggestions`), `auditData.ts` (`AnswerRow.filledByAi`, `fillAnswer`).
Test: `tests/unit/services/filledAnswers.test.ts`, `dbService.results.test.ts`, `dbService.scores.test.ts`, `mappingService.test.ts`, `tests/unit/features/evidence/auditData.test.ts`.

**Interfaces, produces:**

```ts
// filledAnswers.ts
export interface FilledAnswers { holderId: string; itemIds: ReadonlySet<string> }
export async function filledAnswersOf(projectId: string): Promise<FilledAnswers>       // items whose latest decision is `auto_fill`, and the head auditor holding their rows
export function isFilledByAi(row: { userId: string; itemId: string }, filled: FilledAnswers): boolean
/** Before an auditor saves anything on an item: an answer the AI filled in becomes their row. `result`, when it is another answer, drops the AI's reason and pictures. */
export async function takeOverFilledAnswer(projectId: string, itemId: string, userId: string, result: ChecklistItemStatus | null): Promise<void>
// DbAuditResult and GET /projects/:id/results gain filledByAi: boolean
// auditData.ts
export interface FillAnswerInput { projectId: string; itemId: string; guidelineId: string; holderId: string; result: AnswerStatus; findings: string; images: EvidenceImage[]; replacing: { findings: string | null } | null }
fillAnswer(input: FillAnswerInput): Promise<boolean>        // false: a person's answer is there, and stays
withdrawFill(input: { projectId: string; itemId: string; holderId: string; findings: string | null }): Promise<boolean>        // deletes the AI's own row, matched as for replacing
takeOverFilledAnswer: as above
```

- `fillAnswer`, new: insert, then read the item's rows again; if any other row is there, delete its own and answer false. Replacing: one update that matches the row, its holder, the old findings and empty notes; no row changed → false.
- `takeOverFilledAnswer` is one update that matches the row and its holder. With a row of the auditor's own already there, the AI's row is removed. Each save calls it before its own write and again after it, also `acceptSuggestions` for linked items, so an AI answer written in between doesn't stay beside theirs.
- `saveAuditFindings` with an empty text, or the AI's own, saves nothing and takes nothing over. `saveEvidenceImages` that takes over keeps the AI's pictures and adds the new ones; after that it replaces the list, as today.
- An AI answer isn't counted in the agreement score. The copying between linked items counts its item as answered, so it is never written over; that copying reads only the auditor's own answers here, and approved projects' answers, as today.
- A database without the evidence tables has no AI answers; any other failed read is an error, as for the answers themselves.

- [ ] **Tests (red):** an auditor's note, findings, photo or answer on a filled-in item → one row, theirs, with the AI's reason kept, or dropped when the answer is another one; a head auditor's own older row without an `auto_fill` decision is never taken over (2 such rows exist today); a person's answer arriving during `fillAnswer`, or the AI's arriving during a person's save → one row, the person's; an unchanged or empty finding on a filled-in item → still the AI's, reason kept; a photo → the AI's pictures and the new one;
  findings edited meanwhile → replacing answers false; the agreement score with and without AI answers; a linked item the AI filled in is neither offered nor overwritten; no evidence tables → no AI answers, any other failed read → an error; projects without any decision behave as before (the existing tests pass unchanged).
- [ ] **Code**, green, commit `feat: hold the AI's answers for the project until an auditor takes them over`.

### Task 19: Fill in

**Files:** Create `autoAnswers.ts`. Modify `appAudit.ts`, `types.ts` and `repository.ts` (origin `auto_fill`), `decisions.ts` (export `evidencePaths`, `signEvidence`; `takeOverFilledAnswer` before `applyAnswer`, which changes every row of an item; requests still accept only `card` and `answer_button`), `views.ts`. Test: `autoAnswers.test.ts`, `decisions.test.ts`, `appAudit.fill.test.ts`.

**Interfaces, produces:**

```ts
export type FillPlan =
  | { kind: 'fill'; decisionToo: boolean; replacing: { findings: string | null } | null }      // decisionToo false: a crash came between the decision and the answer
  | { kind: 'withdraw'; findings: string | null }
export function mayFill(suggestion: Suggestion, proven: boolean, rows: readonly AnswerRow[], decisions: readonly Decision[]): FillPlan | null      // rows and decisions of that item only
export async function fillProvenAnswers(deps: FillDeps, input: { projectId: string; suggestions: readonly Suggestion[]; proven: ReadonlySet<string> }): Promise<string[]>      // the items filled in; never throws
```

`mayFill`: any decision by a person or `auto_match` → null; any row that isn't the AI's → null. Proven: the AI's row already holds this answer and reason, and this suggestion's `auto_fill` decision is there → null. Otherwise → `fill`, with `replacing` when the AI has a row, and `decisionToo` unless this suggestion's decision is there.
Not proven: the AI's row from an earlier suggestion with another answer → `withdraw`; the same answer, no answer, or no row → null.

`fillProvenAnswers`, per item: submission status and rows read afresh; decision (`accepted`, origin `auto_fill`, `userId: null`); then `fillAnswer`. When that answers false and the person's answer is the same, an `auto_match` decision follows, so theirs isn't shown as the AI's.

- [ ] **Tests (red):** `mayFill` as a table, with a note only, a flag only and a person's decision only; a proven answer → one decision, one row under the head auditor, reason and picture in it, and the same for each twin; an earlier AI "yes" and a new unproven "no" → the "yes" is gone and the "no" is a suggestion; an unproven "yes" again, or no answer → the earlier one stays; a suggestion with any review mark, or not in `proven` → nothing; a submitted audit → nothing; a crash after the decision → the next turn writes the answer once, also when it replaces an earlier one;
  the same answer given by a person at that moment → theirs, not marked as the AI's; checks of picked items, public pages and code never fill in; Keep → the row is the auditor's and the decision theirs; Change without a reason → 422, with one → their answer, without the AI's reason; a request with origin `auto_fill` → 422.
- [ ] **Code**, green, commit `feat: fill in the answers an audit can prove`.

---

## The website

**Before editing any screen:** the `frontend-design` skill, then the final look goes to the user once, as choices, together with Task 9's.

### Task 20: The App section and Create Project

**Files:** Create `components/WholeAudit.tsx`, `components/AuditProgress.tsx`, `useWholeAudit.ts`, `components/AutoAuditTick.tsx`. Modify `types.ts`, `api.ts`, `useEvidence.ts`, `barStatus.ts`, `appState.ts`, `components/AppRunSection.tsx`, `AppItemPicker.tsx`, `RunSummary.tsx`, `RunResults.tsx`, `EvidencePanel.tsx`,
`features/projects/pages/CreateProjectPage.tsx`. Test: matching files under `frontend/tests/unit`, `frontend/tests/e2e/appEvidence.spec.ts`, `projectManage.spec.ts`.

- [ ] **Tests (red), App section:**
  - "84 screens saved 26 Dec"; "Saving the app's screens…" while saving, read again every 10 seconds;
  - "122 items · about $5–13 · stops at $15" ("up to $1" when the low end is 0) and "Audit this checklist"; no amount with the free AI; off, with the reason, when it can't start;
  - "Check only some items" is folded and works as today;
  - running: "48 of 122 done · 31 answered · 17 need a closer look", "It goes on if you close this page.", Stop, then "Stopping…"; waiting: "Goes on tomorrow at 09:10", read every 60 seconds instead of every 3;
  - ended with some left: "Audit the 14 left"; Re-assess isn't offered for an audit.
- [ ] **Tests (red), Create Project:** the box shows only when the chosen platform is connected, starts unticked, and names the project and the price; ticked → the audit starts after the project exists, and a refusal shows on the project's page, never as a failed creation; unticked → nothing starts; it follows a change of platform or checklists.
- [ ] **Code**, green, 375 px and 768 px in Playwright, commit `feat: audit a whole checklist from the App section or on creating a project`.

### Task 21: The audit page and the report

**Files:** Create `components/AiFilledToggle.tsx`. Modify `state.ts` (`isFilledByAi`, `provenance`, `suggestionState`, `responseAction`), `components/ProvenanceBadge.tsx`, `SuggestionCard.tsx`, `ItemSuggestion.tsx`, `EvidenceBar.tsx`, `EvidenceDrawer.tsx`, `useResponseFlow.ts`, `useReportDecisions.ts`, `barStatus.ts` (`SUGGESTIONS_NOTE`),
`store/useStore.ts` (`reloadAnswers(projectId)`; a save on a filled-in item turns the AI's row, with its reason and pictures, into the auditor's), `types/index.ts`, `AuditPage.tsx`, `ReportsPage.tsx`, `README.md` (lines 291, 356, 447). Test: `state.test.ts`, `ProvenanceBadge.test.tsx`, `SuggestionCard.test.tsx`, `responseFlow.test.tsx`, `useStore.actions.test.ts`, audit page tests, `frontend/tests/e2e/auditWorkflow.spec.ts`, `reviewScoreReports.spec.ts`.

- [ ] **Tests (red):**
  - a filled-in answer shows as chosen to every auditor without a row of their own, with "Filled in by AI · 26 Dec", its reason and picture, Keep and Change; after Keep the badge says accepted, and one answer and one set of pictures remain;
  - clicking the same answer is Keep; another answer asks for the reason; typing a note or finding first loses nothing; clicking into a box and out again saves nothing; a first and a second photo leave the AI's pictures there;
  - answers appear while the audit runs, without a reload and without touching text being typed;
  - the filter counts and shows those nobody kept or changed; the submit box says "31 filled in by AI, 12 nobody has looked at yet" and still submits;
  - the head auditor and the report see "Filled in by AI"; no auditor's name stands beside it;
  - the note says "In a whole-checklist audit, answers with proof are filled in and marked. Everything else changes nothing until you accept or override it."
- [ ] **Code**, green, 375 px and 768 px in Playwright, commit `feat: show, keep and change the answers the AI filled in`.

### Task 22: Through the website, then review

- [ ] Real server and website on this computer, with the in-memory stand-in database, the practice app and a stand-in AI: connect once; create a second project with the box ticked; restart the server while it saves screens and again while it answers; touch nothing else. Every item ends with an answer or a reason. Then Keep, Change, the filter, submit, the report, a bot check, Stop, "Audit the N left". Screenshot each step, phone width included.
- [ ] `code-review` on the diff; fix; HawkScan if its key is set up; full backend and frontend suites once; `verification-before-completion`; `completion-report`; clean up the test files.
- [ ] Ask before pushing. After it: ask before the paid trial of 10 random items, check each filled-in answer against its picture, report the wrong ones; ask before the full audit.
