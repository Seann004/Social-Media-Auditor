# App check search quality Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (native, in this session). Steps use checkbox syntax.

**Goal:** fewer wasted steps, proof from more places (help pages, menus), quotes checked against the whole page, a per-item search plan, and a measured accuracy score.

**Architecture:** changes stay inside `backend/src/features/evidence`. The app check loop (`appCheck.ts`) gains a per-page memory of dead-end actions and a search plan. The judge (`appJudge.ts`) gains help-page passages from the project's latest finished pages run. The shared assessor (`runnerAssess.ts`) verifies a quote against every sent passage of its page.

**Tech stack:** TypeScript, Playwright, vitest, Supabase repository (with the memory repository in tests).

**Spec:** the approved plain-language plan at `C:\Users\den51\.claude\plans\jiggly-strolling-popcorn-of-666f866c-0539-44ef-a8ea-3aaa9fce3e98.md`, plus the probe findings below.

## Probe findings (9 Dec, free, audit Chrome and the database, read-only)
- **TikTok's "More" opens its menu on click** (20 new entries: General, Help Center, Log out…). Hover does nothing. The step was labelled "page unchanged" because `pageDetail` (in `appStepNotes.ts`) says that whenever the address stays the same. That wrong label is the real bug.
- **The unverified Family Pairing quote is real text,** but it sits in slice #2 of the settings page while the judge named slice #1. `draftQuotes` in `runnerAssess.ts` checks only the named passage.
- **TikTok's settings tabs only scroll one long page whose whole text is already read.** Plan item 2b gains nothing on TikTok. It is dropped unless you want it for other apps (asked at the test-plan gate).

## Global constraints
- No AI call is added. The search plan is worked out from the item's words.
- Nothing new may click an entry inside a menu. The AI's safety rules are unchanged.
- The help pages are read only by the pages run. The app check never leaves the app.

## Review focus
1. A click that opens and closes the same menu twice: the dead-end memory must not refuse a menu click whose first result was "menu opened".
2. A project with no pages run, or one still running: the judge works exactly as today.
3. A quote found in two slices: it is tied to the first slice that holds it, on the same page only, never another page.
4. Item wording that fits two kinds (for example "report messages from strangers"): the bigger budget wins.
5. Only teen accounts plus a "between people" item: the note is recorded once and the check still runs its normal budget.

### Task 1: Name what a click showed
- Modify `appStepNotes.ts` `pageDetail`: when the address is unchanged but the controls gained 3 or more named elements, return `page unchanged; a menu or panel opened with: "A", "B", … (+N more)`, listing up to 8 names. The existing "now showing" message keeps priority.
- Test: `tests/unit/features/evidence/appStepNotes.test.ts` (or the existing pageDetail tests). Same address with 5 new links gives the menu wording; with 1 new element, "page unchanged".

### Task 2: Remember dead ends per page
- Modify `appRepeat.ts`: add `deadEnds` (a map from page-state key to done actions that changed nothing). `isDeadEnd(memory, action, el, view)` is true when an earlier action with the same label, done on an identical page state, changed nothing.
- `appCheck.ts` keeps the memory, immutably, and refuses with the existing `REPEATED_ACTION` text.
- A step whose detail says a menu opened is not a dead end.
- Tests: `appCheck` unit test with a fake page where "More" does nothing: More → Profile → back → More gives the 3rd More refused. A TikTok-like "More" that opens a menu is never refused.

### Task 3: Quotes against the whole page
- Modify `runnerAssess.ts` `draftQuotes`: if the named passage fails, try the other sent passages with the same `pageId`, in position order. When one matches, the quote is verified and tied to that passage. Never another page.
- Tests: `runnerAssess` unit test with two slices of one page and the quote in the second: verified, tied to slice 2. Quote text from another page: unverified.

### Task 4: Help pages as proof (2a)
- Repository: add `latestResultRunOfSource(projectId, source)` to `EvidenceRepository`, the memory repository and the Supabase repository.
- New `appHelpPages.ts`: `helpPassagesFor(item, pages, passages, max)` ranks with `rankPages`/`contentWords` (in `appRelevance.ts`) and returns up to `APP_HELP_PASSAGES` (config, 6) passages of pages scoring > 0.
- `appRunner.ts`: load once per run (the latest finished `pages` run → `listPages` → `listPassagesOfPages`) and pass to `judgeItem` as `helpPassages`.
- `appJudge.ts`: send them after the step passages within the token budget. The page's URL and title are already part of each passage's page, so the reason can name the Help Center.
- Tests: `appJudge` test: with help passages, the assess input holds them and a quote of one is verified. Without, the input is unchanged. Repository test for the new lookup in the memory repo.

### Task 5: Search plan per item (2c)
- New `appSearchPlan.ts`: `searchPlanFor(item, accounts)` returns `{ kind: 'setting'|'content_action'|'between_people'|'default', places: string, maxSteps: number, missingAccount: string|null }`.
  - Words: content action is report/block/flag/mute + post/video/comment; between people is message/follow/tag/mention/contact/stranger/adult; default is "by default"/"default".
  - Budget: 25 for content action and between people, 15 otherwise (`APP_MAX_STEPS_PER_CHECK`, new `APP_MAX_STEPS_WIDE_CHECK`).
  - `missingAccount` is "an adult test account" when the kind is between people and no adult account exists.
- `appAgent.ts` `StepPrompt` gains `lookFirst: string`, rendered as a capped field. The system prompt points to it.
- `appCheck.ts` uses `deps.maxSteps ?? plan.maxSteps` and records one system step with the missing-account note.
- Tests: `appSearchPlan.test.ts` (each kind, the tie-break, the missing account); `appAgent.test.ts` (field present and capped); `appCheck` test (budget used, note recorded once).

### Task 6: Free scored set (4a)
- `tests/fixtures/knownAnswers.ts`: 10 items for the fake social app, each with the deciding text.
- New fake pages in `socialApp.ts`, including a post with a "…" menu holding "Report", and a help page served by the fake app world as the pages capture.
- `tests/integration/features/evidence/appAccuracy.test.ts`: for each item, run `runCheck` with a scripted AI that only finishes (worst case, so this measures the free machinery: sweep, menus, help pages), then `judgeItem` with a recording fake assess. Count items whose sent passages hold the deciding text, print the score, and assert it is at least the baseline set when first green.

### Task 7: TikTok scoring script (4b)
- `scripts/scoreTikTok.ts` reads `scripts/tiktokKnownAnswers.json` (`[{itemId, expected: 'yes'|'no'}]`). It prints the item count and the cost estimate, then needs `--yes` to start. It runs `runAppAudit`'s pieces for those items and prints right / wrong / no answer per item, plus the score.
- No automated test for the paid run. A unit test covers the scoring table from given suggestions.

### Finish
- Full suite and both type checks.
- Probes: menu wording on TikTok "More"; quote re-check on the stored passages.
- Code review, commit (no push), completion report. The paid scoring run happens only after a yes.
