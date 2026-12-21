# App check no-answer fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fewer "no answer" results on real apps: keep doubted answers, make "no" provable, let the AI read past nameless and covered buttons, search help centres without touching accounts, stop honestly at an app's daily time limit, and judge missed items again at the end of the run.

**Architecture:** All changes are in `backend/src/features/evidence` (the app check) plus the flag label in the website. The settings tour runs inside the first item's `runCheck`, so its steps are stored like any others and reach later items through the run memory. The final re-judge holds back storing an item's first judgement when it is no answer or partial, and stores the better of the two judgements at the end of the run. One suggestion per item per run is kept, as `addSuggestion` requires.

**Tech Stack:** TypeScript, Node, Playwright, Vitest, Supabase, React.

**Spec:** `C:\Users\den51\.claude\plans\jiggly-strolling-popcorn-of-666f866c-0539-44ef-a8ea-3aaa9fce3e98.md` (approved plain-language plan) and `C:\Users\den51\.claude\reports\2026-12-21-app-check-root-cause\REPORT.md`.

## Global Constraints

- No app names in app-check code: `tests/unit/features/evidence/noAppNames.test.ts` must pass.
- The untouched account is never changed: no typing, switching, choosing or saving on it. `appSafety.ts` `untouched` rule unchanged.
- Nothing is sent, posted or deleted. Bot checks are never solved.
- Tests never call Claude and never touch real data. They use fakes (`fakeAgent.ts`, `socialApp.ts`, `helpSite.ts`) and the memory repository.
- `APP_PROMPT_VERSION = 'app-evidence-v12'`.
- New flag type id: `second_check_unconfirmed`. Its reason: `A second check did not confirm this answer from the quoted text.` Website label: `Second check not sure`.
- Time-limit block reason (exact): `The app says this test account reached its daily time limit.`
- Run summary for a time-limit stop (exact): `The app's daily time limit for a test account was reached; run the rest another day`.
- `APP_TOUR_MAX_SECTIONS = 40`, `APP_HELP_PASSAGES = 10`, `APP_MAX_HELP_SEARCHES = 3`.
- Untouched refusal text (exact): `This account is kept untouched so its settings show the app's defaults; nothing on it may be changed or typed into. To search help pages use search_help; to search inside the app, switch to an account that is not kept untouched.`

## Review Focus

1. A doubted answer must still never be auto-accepted, and must show its flag on the card. Test in Task 1 (flags plus card label).
2. The tour must never open a skipped or destructive section, and never act on the untouched account beyond opening pages. Test in Task 2 (fake settings with a "Log out" and a "Delete account" section: both named as skipped, never opened).
3. A test name such as `send-message` or `delete-post` must still be refused. Test in Task 3.
4. A help search must never type into the app session, and must refuse a POST form or an off-guard address. Test in Task 4.
5. A time-limit page met during the tour stops the run too, with no "no" resting on an incomplete tour. Test in Task 6.

---

### Task 1: Keep doubted answers with a flag

**Files:**
- Modify: `backend/src/features/evidence/claimCheck.ts` (`withdrawnClaim` is replaced by `unconfirmedClaim`)
- Modify: `backend/src/features/evidence/appJudge.ts` (`confirmClaims`)
- Modify: `backend/src/features/evidence/types.ts` (`FlagType`, `AssessedItem.secondCheckUnconfirmed?: boolean`)
- Modify: `backend/src/features/evidence/flags.ts` (`FlagInput.secondCheckUnconfirmed?: boolean`, `computeFlags`)
- Modify: `backend/src/features/evidence/runnerAssess.ts` (pass the field into `computeFlags`)
- Modify: `frontend/src/features/evidence/types.ts` (`FlagType`, `FLAG_LABEL`)
- Check: `backend/supabase/migrations/*.sql` for a constraint on flag types. If one exists, add migration `00N_second_check_flag.sql`.
- Test: `tests/unit/features/evidence/claimCheck.test.ts`, `flags.test.ts`, `appJudge.test.ts`, `frontend/tests/unit/features/evidence/components/SuggestionCard.test.tsx`

**Interfaces:**
- Produces: `unconfirmedClaim(result: AssessedItem): AssessedItem`. It keeps `suggestedResult` and the quotes, and sets `confidence: 'low'` and `secondCheckUnconfirmed: true`. The reason is unchanged.

- [ ] Step 1: Write failing tests:
  - `unconfirmedClaim` keeps `"yes"` and the quotes, and sets low confidence and the marker.
  - `computeFlags({..., secondCheckUnconfirmed: true})` includes `{ type: 'second_check_unconfirmed', reason: 'A second check did not confirm this answer from the quoted text.' }`.
  - In `appJudge.test.ts`, a fake `verifyClaim` returning `supported: false` stores a `"yes"` suggestion with that flag, where today the result is null.
  - `SuggestionCard` shows `Second check not sure`.
- [ ] Step 2: Run them (`npx vitest run <files>` in backend/frontend). Expected: they fail.
- [ ] Step 3: Implement. Delete `withdrawnClaim` (no other callers).
- [ ] Step 4: Run them. Expected: they pass.
- [ ] Step 5: Commit `fix: keep answers the second check doubts, flagged for the auditor`.

### Task 2: Settings tour at the start of the run

**Files:**
- Modify: `backend/src/features/evidence/appCheck.ts`:
  - `CheckInput.tour?: boolean`;
  - a new inner `runSettingsTour()`;
  - `recordFullSweep` becomes per account (a `sweptAccounts` set replaces `sweepRecorded`);
  - tour steps are not counted against `maxSteps`.
- Modify: `backend/src/features/evidence/config.ts` (`APP_TOUR_MAX_SECTIONS = 40`, `APP_PROMPT_VERSION` to v12)
- Modify: `backend/src/features/evidence/appRunner.ts` (`checkOne` passes `tour: true` for the first item only)
- Test: `tests/unit/features/evidence/appCheck.tour.test.ts` (new), `tests/unit/features/evidence/appRunner.test.ts`
- Fixture: `tests/fixtures/socialAppExtras.ts` (settings with 6 sections plus "Log out" and "Delete account")

**Interfaces:**
- Consumes: the existing closures `switchAccount`, `signInByItself`, `noteSettingsLinks`, `openSettingsByItself`, `recordFullSweep` and `stoppedByBlock`.
- Produces: `CheckInput.tour`. When it is true, before the AI loop and for each account in `input.accounts`, untouched accounts first:
  1. switch to the account and sign in by itself;
  2. open the app start page;
  3. keep calling `openSettingsByItself` until no untried sections remain, the account changes, or `APP_TOUR_MAX_SECTIONS` sections are opened;
  4. call `recordFullSweep()` for that account.
  Each step goes through the same rules and is recorded with the description `checked the settings sections`. A block page ends the tour for that account: no sweep is recorded, and a time limit is handled as in Task 6. The `APP_MAX_AUTO_OPEN_STEPS` limit applies only to the end-of-check backup.

- [ ] Step 1: Write failing tests:
  - With `tour: true`, two accounts and a scripted agent that finishes at once, the steps hold one sweep line per account (`isFullSweep`). "Log out" and "Delete account" are listed as skipped and never opened.
  - Tour steps don't reduce the AI's step budget: the agent still gets `maxSteps` decisions.
  - A block page in the tour means no sweep line for that account.
  - In the runner test, only the first item's check gets `tour: true`. The second item's judge input includes the first item's sweep lines.
- [ ] Step 2: Run them. Expected: they fail.
- [ ] Step 3: Implement.
- [ ] Step 4: Run all `appCheck*.test.ts` and `appRunner*.test.ts`. Expected: they pass.
- [ ] Step 5: Commit `feat: tour every settings section at the start of an app run`.

### Task 3: Button names from test ids, and menu buttons allowed

**Files:**
- Modify: `backend/src/features/evidence/appReadSource.ts` (`nameOf`: last candidate is a test-id attribute)
- Modify: `backend/src/features/evidence/appSafetyPublic.ts` (final-action check)
- Test: `tests/unit/features/evidence/appRead.test.ts`, plus the existing public-safety test file (find it with `grep -l checkPublishing tests/unit`)

**Interfaces:**
- `nameOf` reads `data-testid`, `data-test-id`, `data-test` and `data-e2e`, in that order, only when every other candidate is empty. It splits on `-`, `_`, `.` and camelCase, lower-cases, and joins with spaces: `browse-more` becomes `browse more`, `sendMessageBtn` becomes `send message btn`.
- In `appSafetyPublic.ts`, an empty-named element with `state.opensPopup === true` or `state.expanded !== undefined` is not final. Every other rule is unchanged.

- [ ] Step 1: Write failing tests:
  - An icon button with `data-e2e="browse-more"` reads as name `browse more`.
  - A named button keeps its own name.
  - A nameless `aria-haspopup="menu"` button is allowed by the click rules.
  - A nameless plain button is still refused (`Cannot tell what this button submits`).
  - A button named by test id `send-message` is refused as a final action.
- [ ] Step 2: Run them. Expected: they fail.
- [ ] Step 3: Implement.
- [ ] Step 4: Run them, plus `noAppNames.test.ts`. Expected: they pass.
- [ ] Step 5: Commit `fix: name icon buttons by their test id and allow menu buttons with no name`.

### Task 4: search_help action through the signed-out help reader

**Files:**
- Create: `backend/src/features/evidence/appHelpSearch.ts`
- Modify:
  - `appAgent.ts`: action schema `{ type: 'search_help', text: string ≤ 100 chars }`, plus a rule line explaining it;
  - `appCheck.ts`: handle the action through `deps.searchHelp`, count at most `APP_MAX_HELP_SEARCHES` per check, and record a done step whose detail lists the result titles;
  - `appSafety.ts`: `search_help` needs no account and passes the untouched rule; change `UNTOUCHED_REASON` to the exact text in Global Constraints;
  - `appRunner.ts`: supply `searchHelp` in `checkDeps`;
  - `appHelpPages.ts`: the result pages count as help pages of the run;
  - `config.ts`: `APP_MAX_HELP_SEARCHES = 3`.
- Fixture: `tests/fixtures/helpSite.ts` gets a GET search form (`<form action="/search" method="get"><input type="search" name="q">`), a `/search?q=` results page listing two article links, and a POST form on another page.
- Test: `tests/unit/features/evidence/appHelpSearch.test.ts` (new), `appCheck.helpSearch.test.ts` (new), `appAgent.test.ts`

**Interfaces:**
- `searchFormUrl(page: { url: string; html: string }, text: string): string | null`. It finds a `form` whose method is GET or missing, holding an `input` of type search, or named `q`, `query`, `search` or `keyword`. It returns the action URL resolved against the page, with that input set to `text`. Otherwise it returns null.
- `searchHelp(ctx: RunCtx, input: { text: string; startUrls: string[] }): Promise<{ read: Array<{ url: string; title: string | null }> }>`. It loads each start URL in its own signed-out browser context (`ctx.browser().newContext()`) until one has a search form. It then captures the results page and up to 3 of its article links with `capturePages` (guard and robots on), stores them with `storePage`, and returns what was read. It never uses an app session.
- `CheckDeps.searchHelp?: (text: string, startUrls: string[]) => Promise<{ read: Array<{ url: string; title: string | null }> }>`. The start URLs are the check's help links plus the app start page.

- [ ] Step 1: Write failing tests:
  - `searchFormUrl` builds `https://help.test/search?q=private+account` from the GET form.
  - It returns null for the POST form, and for a page with no form.
  - `searchHelp` against the help-site fixture reads the results page and its articles. No app session page is opened.
  - In `appCheck`, a scripted `search_help` on the untouched account is done (not refused) and calls `deps.searchHelp` once. A 4th search in one check is refused.
  - A `type` action on the untouched account is refused with the new text.
- [ ] Step 2: Run them. Expected: they fail.
- [ ] Step 3: Implement.
- [ ] Step 4: Run them. Expected: they pass.
- [ ] Step 5: Commit `feat: search help centres with SafetyAudit's own signed-out reader`.

### Task 5: Covered buttons, with a card hover then a keyboard press

**Files:**
- Modify: `backend/src/features/evidence/appRead.ts` (new `cardHoverPoint`)
- Modify: `backend/src/features/evidence/appSessionActions.ts` (`clickElement`)
- Fixture: `tests/fixtures/socialAppLayouts.ts`, new `withCoveredCardMenu(homeHtml)`: a post card whose "…" button sits under a transparent overlay until the card is hovered, and whose menu shows "Report" and "Not interested".
- Test: `tests/unit/features/evidence/appSession.test.ts`

**Interfaces:**
- `cardHoverPoint(world: IsolatedWorld, ref: string): Promise<Point | null>`: the centre of the nearest ancestor whose area is at least 4 times the element's, or null.
- `clickElement` tries, in order:
  1. `elementPoint`;
  2. the hover on the element (`pointAfterHover`);
  3. a hover on `cardHoverPoint`, a wait of `APP_HOVER_SETTLE_MS`, then `elementPoint`;
  4. `focusElement`, then `keyboard.press('Enter')`, with the detail `Pressed by keyboard, as the button was covered.`
  It fails with `COVERED` only if all four fail.

- [ ] Step 1: Write failing tests:
  - Clicking the covered "…" on `withCoveredCardMenu` opens the menu: the next read shows "Report".
  - An element that is gone fails with `COVERED`.
- [ ] Step 2: Run them. Expected: they fail.
- [ ] Step 3: Implement.
- [ ] Step 4: Run all `appSession*.test.ts`. Expected: they pass.
- [ ] Step 5: Commit `fix: open menus hidden until a card is hovered, and press covered buttons by keyboard`.

### Task 6: Daily time limit stops the run honestly

**Files:**
- Modify: `appSafetyBlock.ts`. Add `TIME_LIMIT_REASON` (exact text in Global Constraints). `detectBlock` returns it when the text matches `/\b(reached your daily (time )?limit|daily (time )?limit (reached|is up)|time limit reached|you've reached your time limit)\b/i`, checked before the other soft rules. `isClearableBlock(TIME_LIMIT_REASON)` is false.
- Modify: `runnerFinish.ts`. `StopReason` gains `'app_time_limit'`.
- Modify: `itemRun.ts`. `appPartialSummary` gives the exact summary text for `'app_time_limit'`.
- Modify: `appRunner.ts`. In `checkItems`, an item whose `stoppedBy.detail === TIME_LIMIT_REASON` (in the tour or the item) sets `progress.stop = 'app_time_limit'` after storing that item's blocked judgement. The remaining items become "not checked".
- Fixture: `socialAppExtras.ts`, a `/limit` page "You've reached your daily limit".
- Test: `appSafetyWords.test.ts` (or the block tests), `appRunner.test.ts`

- [ ] Step 1: Write failing tests:
  - `detectBlock` on the limit page returns `TIME_LIMIT_REASON`, and `isClearableBlock` returns false for it.
  - A settings page that says "Daily limit: set a time limit" is not a block.
  - In a 3-item runner test where item 1 lands on `/limit`, items 2 and 3 are not checked, the run summary has the exact text, and the fake agent is called no more after the limit.
- [ ] Step 2: Run them. Expected: they fail.
- [ ] Step 3: Implement.
- [ ] Step 4: Run them. Expected: they pass.
- [ ] Step 5: Commit `fix: stop an app run at the app's daily time limit with a clear reason`.

### Task 7: Judge missed items again at the end of the run

**Files:**
- Modify: `appJudge.ts`. Split `judgeItem` into `judgeRound(ctx, input): Promise<PendingJudgement>`, which does everything up to the round, and `storeJudgement(ctx, pending, highlighter): Promise<Suggestion | null>`, which runs `storeRound`. `judgeItem` stays as `judgeRound` then `storeJudgement`.
- Modify: `appRunner.ts`. In `checkOne`, an item whose round's result is null or `partially` is kept pending (not stored). After `checkItems`, `rejudgePending` judges each pending item again with:
  - `earlierSteps` set to every other item's memory steps from the whole run;
  - the latest `helpPagesOf`.
  It stores the new judgement if the result is `yes` or `no` with at least one verified quote; otherwise it stores the first. Pending items are always stored, including on stop, timeout or abort (in a `finally`), so nothing is lost.
- Modify: `config.ts`, `APP_HELP_PASSAGES = 10`.
- Test: `appRunner.test.ts`, `appJudge.test.ts`

**Interfaces:**
- `PendingJudgement`: `{ itemId: string; round: Round; batch: BatchContext; verifiedAnswer: boolean }`, where `verifiedAnswer` is true when the result is yes/no and a quote verifies. Quotes are checked the same way `storeRound` does; extract and export that check from `runnerAssess.ts` as `verifiedQuotes(round, itemId)`.
- `rejudgePending(ctx: RunCtx, setup: CheckSetup, pending: PendingJudgement[], memory: AppStep[]): Promise<Suggestion[]>`.

- [ ] Step 1: Write failing tests:
  - A 2-item run where item 1's proof page is captured only during item 2: the fake judge answers null first and "yes" with a matching quote on the second call. Item 1 ends with one stored "yes".
  - When the second judgement is also null, the first is stored once.
  - A run stopped by the token cap still stores every pending item.
  - `APP_HELP_PASSAGES` is 10.
- [ ] Step 2: Run them. Expected: they fail.
- [ ] Step 3: Implement.
- [ ] Step 4: Run the whole evidence unit and integration suite. Expected: it passes.
- [ ] Step 5: Commit `feat: judge missed app-check items again at the end of the run with all its evidence`.

### Task 8: Prompt rules and final checks

**Files:**
- Modify: `appAgent.ts` rules:
  - a new rule: "To search help pages use search_help. To search inside the app, switch to an account that is not kept untouched; if there is none, finish and say a second test account is needed."
  - Rule 8's mention of the app's search box stays, but now points to these options.
- Test: `appAgent.test.ts` (the rule text is present)

- [ ] Step 1: Write the failing test.
- [ ] Step 2: Run it. Expected: it fails.
- [ ] Step 3: Implement.
- [ ] Step 4: Run it. Expected: it passes.
- [ ] Step 5: Run the full checks: `cd backend && npx vitest run && npx tsc --noEmit`, and `cd frontend && npx vitest run && npx tsc --noEmit`. Expected: all pass.
- [ ] Step 6: Commit `feat: steer app-check searches away from the untouched account`.

Fix 6 (extra test accounts) is set up by the user on the website. There is no task.
