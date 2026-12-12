# Stage 0: measure across apps — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the app check's scoring app-neutral and fair: fixed held-back sets per app, an in-app vs not-in-app split in every score, a before/after verdict, the free scored set on three fake-app layouts, a guard against app names in the check's code, and support for drafted Instagram answers.

**Architecture:** Pure scoring logic stays in one testable module (`backend/scripts/knownAnswerScore.ts`); the CLI (`backend/scripts/scoreApp.ts`) only reads files, runs, fetches and prints. Answers files move to `backend/scripts/knownAnswers/`, one per app/project. The fake social app gets a `settingsLayout` mode; the existing free scored set runs once per layout with its own floor.

**Tech Stack:** TypeScript (ESM, tsx), zod, vitest, Playwright-backed fake app fixtures, Supabase repositories.

**Spec:** `docs/superpowers/specs/2026-12-14-app-check-any-app-design.md` (stage 0), plain-language plan `C:\Users\den51\.claude\plans\jiggly-strolling-popcorn-of-666f866c-0539-44ef-a8ea-3aaa9fce3e98.md`.

## Global Constraints

- No code or prompt under `backend/src/features/evidence` names a specific app.
- Held-back items are never sampled while fixing; they are scored only all together in a gate run.
- A stage is kept only if in-app right answers rise and wrong answers do not rise, on the same fixed held-back set (about 12 items per app).
- No paid run without `--yes`, and no paid run without asking the owner first. Tests never call the paid AI or touch real data.
- No database schema change, no screen change.
- Commit format `type: description`, no attribution lines, commit by explicit path.

## Review Focus

1. Two answers files listing the same item twice: parse refuses with the item id (test in Task 1).
2. Comparing results of different answers files or different item lists: refused, not a silent verdict (test in Task 3).
3. A quote with a null pageId or an unverified quote: never counts as in-app (test in Task 3).
4. A gate result with items "not run": the verdict is "not kept" and says why (test in Task 3).
5. A held set drawn from a file with few "no" answers: at least one "no" is held whenever the pool has any (test in Task 2).

---

### Task 1: App-neutral scoring module and CLI

**Files:**
- Move: `backend/scripts/tiktokScore.ts` → `backend/scripts/knownAnswerScore.ts`
- Move: `backend/scripts/scoreTikTok.ts` → `backend/scripts/scoreApp.ts`
- Move: `backend/tests/unit/scripts/tiktokScore.test.ts` → `backend/tests/unit/scripts/knownAnswerScore.test.ts`
- Move: `backend/scripts/tiktokKnownAnswers.json` → `backend/scripts/knownAnswers/tiktok.json`
- Move: `backend/scripts/tiktokKnownAnswers.australia.json` → `backend/scripts/knownAnswers/tiktok-australia.json`
- Modify: `.gitignore` (replace `backend/scripts/.tiktokScoreHistory.json` with `backend/scripts/knownAnswers/.history/` and `backend/scripts/knownAnswers/.results/`)

**Interfaces:**
- Produces: `historyPathOf(answersPath: string): string` → `<dir of answersPath>/.history/<basename without .json>.json`; `resultsDirOf(answersPath: string): string` → `<dir>/.results`.
- Produces: `parseExpected(json: string): ExpectedAnswer[]` now also refuses duplicate item ids.
- `scoreApp.ts` requires `--answers <file>` (no default) and `--project <id>`.

- [ ] **Step 1: Move the files with `git mv`, fix imports and the header comment (no TikTok wording), update the test import path.**
- [ ] **Step 2: Write failing tests** in `knownAnswerScore.test.ts`:

```ts
it('keeps one history per answers file', () => {
  expect(historyPathOf('scripts/knownAnswers/tiktok.json')).toBe(join('scripts/knownAnswers', '.history', 'tiktok.json'))
  expect(historyPathOf('scripts/knownAnswers/instagram.json')).not.toBe(historyPathOf('scripts/knownAnswers/tiktok.json'))
})
it('refuses an answers file that lists an item twice', () => {
  const twice = JSON.stringify([{ itemId: 'a', expected: 'yes', set: 'tune' }, { itemId: 'a', expected: 'no', set: 'held' }])
  expect(() => parseExpected(twice)).toThrow(/a.*twice/)
})
```

- [ ] **Step 3: Run** `cd backend && npx vitest run tests/unit/scripts/knownAnswerScore.test.ts` — Expected: the two new tests FAIL (not defined / no throw), the moved tests pass.
- [ ] **Step 4: Implement** `historyPathOf`, `resultsDirOf` (node `path`), the duplicate check in `parseExpected` (message `Item <id> is listed twice in the answers file.`); in `scoreApp.ts` read `--answers` (throw `Give the answers file with --answers <file>.` when missing), use `historyPathOf` and create the `.history` folder when writing.
- [ ] **Step 5: Run** the test file — Expected: PASS. Run `npx tsc --noEmit -p .` — Expected: no errors.
- [ ] **Step 6: Commit** `refactor: app-neutral known-answer scoring (scoreApp, answers folder, history per file)`.

### Task 2: Fixed held-back sets and gate runs

**Files:**
- Modify: `backend/scripts/knownAnswerScore.ts`, `backend/scripts/scoreApp.ts`
- Create: `backend/scripts/drawHeldSet.ts` (one-off CLI)
- Modify data: `backend/scripts/knownAnswers/tiktok.json`, `tiktok-australia.json` (every item gets `set`)
- Test: `backend/tests/unit/scripts/knownAnswerScore.test.ts`

**Interfaces:**
- `ExpectedAnswer.set: ScoreSet` becomes required (schema error `set must be "tune" or "held"` when missing). `setOf` is removed; `groupOf(answer) => answer.set`.
- `SampleOptions.from` is removed: `sampleItems(pool, { count, seed, history })` samples tune items only.
- Produces: `gateItems(pool: readonly ExpectedAnswer[]): ExpectedAnswer[]` — all held items in file order; throws `There are no held-back items in the answers file.` when none.
- Produces: `drawHeldSet(pool: readonly ExpectedAnswer[], count: number, seed: number): Set<string>` — seeded (reuse `seededRandom`); takes `max(1, round(count × share of "no"))` "no" items when the pool has any "no", the rest "yes"; never more than the pool.
- `scoreApp.ts --gate`: scores `gateItems(pool)`, ignores `--sample`/`--seed`; without `--gate` it samples tune items. `--from` is removed.
- `drawHeldSet.ts --answers <a> [--answers <b> ...] --held 12 --seed <n>`: draws over the union, writes `set` into every item of each file, prints the seed and the held ids per file.

- [ ] **Step 1: Write failing tests:**

```ts
it('samples only tune items', () => {
  const pool = [ea('h1', 'held'), ea('t1', 'tune'), ea('t2', 'tune')]
  expect(sampleItems(pool, { count: 5, seed: 1, history: {} }).map((e) => e.itemId).sort()).toEqual(['t1', 't2'])
})
it('gate scores every held item, in file order', () => {
  expect(gateItems([ea('h2', 'held'), ea('t1', 'tune'), ea('h1', 'held')]).map((e) => e.itemId)).toEqual(['h2', 'h1'])
})
it('gate refuses a file with no held items', () => {
  expect(() => gateItems([ea('t1', 'tune')])).toThrow(/no held-back items/)
})
it('refuses an answer without a set', () => {
  expect(() => parseExpected('[{"itemId":"a","expected":"yes"}]')).toThrow(/set must be/)
})
it('draws the same held set for the same seed, with at least one "no"', () => {
  const pool = [...Array.from({ length: 30 }, (_, i) => ea(`y${i}`, 'tune', 'yes')), ea('n1', 'tune', 'no')]
  const a = drawHeldSet(pool, 12, 7)
  expect(a.size).toBe(12)
  expect(a.has('n1')).toBe(true)
  expect([...drawHeldSet(pool, 12, 7)]).toEqual([...a])
})
```

(`ea(id, set, expected = 'yes')` is a test helper building an `ExpectedAnswer`.)

- [ ] **Step 2: Run** the test file — Expected: the new tests FAIL; delete the old tests that sample `held`/`all` or call `setOf`.
- [ ] **Step 3: Implement** the interfaces above.
- [ ] **Step 4: Run** the test file and `npx tsc --noEmit -p .` — Expected: PASS, no errors.
- [ ] **Step 5: Draw the TikTok held set** (free, no AI): `npx tsx scripts/drawHeldSet.ts --answers scripts/knownAnswers/tiktok.json --answers scripts/knownAnswers/tiktok-australia.json --held 12 --seed <random, printed>`. Check that every item in both files now has `set`, 12 are `held`, and at least one held item is "no".
- [ ] **Step 6: Commit** `feat: fixed held-back sets and gate runs for known-answer scoring` (module, CLI, drawHeldSet, both answers files, test).

### Task 3: In-app label, saved results and the before/after verdict

**Files:**
- Modify: `backend/scripts/knownAnswerScore.ts`, `backend/scripts/scoreApp.ts`
- Test: `backend/tests/unit/scripts/knownAnswerScore.test.ts`

**Interfaces:**
- `scoreAnswers(expected, suggestions: ReadonlyArray<{ itemId: string; suggestedResult: string | null; quotes: ReadonlyArray<{ pageId: string | null; verified: boolean }> }>, stepPageIds: ReadonlySet<string>): ScoreTable`
- `ScoreRow.proof: 'in app' | 'not in app' | null` — null unless the verdict is right or wrong; "in app" when at least one quote is verified and its pageId is in `stepPageIds`.
- `ScoreTable.score` gains `rightInApp: number`, `rightNotInApp: number`.
- Produces: `interface ScoreResult { answersFile: string; projectId: string; runId: string; at: string; tokensUsed: number; itemIds: string[]; score: ScoreTable['score'] }`
- Produces: `costLine(tokensUsed: number): string` → `"<n> tokens, about $<d>"` using `DOLLARS_PER_MILLION_TOKENS = 2.25` (blended estimate from the measured runs: $0.69 for 310k tokens).
- Produces: `compareResults(before: ScoreResult, after: ScoreResult): { kept: boolean; lines: string[] }`.
- `scoreApp.ts`: after the run, reads `repo.getRun(runId)` for `tokensUsed` and `createSupabaseAppRepository(admin).listSteps(runId)` for step page ids. Prints both right counts and `costLine`. With `--gate`, writes the `ScoreResult` to `resultsDirOf(answersFile)/<basename>-<runId>.json`. New mode `--compare <before.json> <after.json>` prints `compareResults` lines and runs nothing.

- [ ] **Step 1: Write failing tests:**

```ts
it('labels a right answer in app only from a verified quote on a step page', () => {
  const t = scoreAnswers([ea('a', 'held'), ea('b', 'held'), ea('c', 'held')], [
    { itemId: 'a', suggestedResult: 'yes', quotes: [{ pageId: 'p-step', verified: true }] },
    { itemId: 'b', suggestedResult: 'yes', quotes: [{ pageId: 'p-help', verified: true }, { pageId: 'p-step', verified: false }] },
    { itemId: 'c', suggestedResult: 'yes', quotes: [{ pageId: null, verified: true }] },
  ], new Set(['p-step']))
  expect(t.rows.map((r) => r.proof)).toEqual(['in app', 'not in app', 'not in app'])
  expect(t.score).toMatchObject({ right: 3, rightInApp: 1, rightNotInApp: 2 })
})
it('keeps a change only when in-app right answers rise and wrong answers do not', () => {
  const before = result({ rightInApp: 2, wrong: 1 })
  expect(compareResults(before, result({ rightInApp: 3, wrong: 1 })).kept).toBe(true)
  expect(compareResults(before, result({ rightInApp: 3, wrong: 2 })).kept).toBe(false)
  expect(compareResults(before, result({ rightInApp: 2, wrong: 0 })).kept).toBe(false)
})
it('refuses to compare results of different answers files or items', () => {
  expect(() => compareResults(result({}), result({ answersFile: 'other.json' }))).toThrow(/same answers file/)
  expect(() => compareResults(result({}), result({ itemIds: ['x'] }))).toThrow(/same items/)
})
it('does not keep a change when either run left items not run', () => {
  const out = compareResults(result({ rightInApp: 1 }), result({ rightInApp: 3, notRun: 1 }))
  expect(out.kept).toBe(false)
  expect(out.lines.join('\n')).toMatch(/not run/)
})
it('gives the cost of a run', () => {
  expect(costLine(310_609)).toBe('310,609 tokens, about $0.70')
})
```

(`result(over)` builds a `ScoreResult` with `answersFile: 'tiktok.json'`, `itemIds: ['a','b']`, zeros elsewhere, with `over` merged into it and its score.)

- [ ] **Step 2: Run** the test file — Expected: new tests FAIL; update existing `scoreAnswers` calls to pass `quotes: []` and an empty set.
- [ ] **Step 3: Implement** the interfaces; `compareResults` lines name before/after right-in-app, right-not-in-app, wrong, no answer, and the verdict with its reason.
- [ ] **Step 4: Run** the test file and `npx tsc --noEmit -p .` — Expected: PASS, no errors.
- [ ] **Step 5: Free dry run:** `npx tsx scripts/scoreApp.ts --project ea9713d6-f6db-449e-8975-f528acd60623 --answers scripts/knownAnswers/tiktok.json --gate` (no `--yes`) prints the held items and the token limit and runs nothing.
- [ ] **Step 6: Commit** `feat: known-answer scores split in-app proof, save gate results and compare before/after`.

### Task 4: Fake app in three layouts, scored per layout

**Files:**
- Modify: `backend/tests/fixtures/socialApp.ts`
- Modify: `backend/tests/integration/features/evidence/appAccuracy.test.ts`

**Interfaces:**
- `SocialMode.settingsLayout: 'linked' | 'tabs' | 'collapsible'`, default `'linked'` (today's behaviour, unchanged).
- `'tabs'`: `GET /settings` serves one page with the main settings plus the bodies of the privacy, notifications, contact, messaging and sharing pages as sections, reached by `role="tab"` buttons that only set `aria-selected` and scroll (as `oneSettingsPage` does); no links to `/settings/*` sub-pages. The help link (k3), Log out and Delete account stay.
- `'collapsible'`: `GET /settings` serves one page where each section is a `<button aria-expanded="false" aria-controls>` revealing a hidden (`hidden` attribute) region on click; the messaging section's options sit in a `role="dialog"` opened by a button; `/home`'s post "…" button is only shown while the post is hovered (as `hoverPostPage`).
- Section bodies are reused from the existing page builders (extract their inner HTML into functions), so the deciding texts in `KNOWN_ANSWERS` are identical in every layout.
- `appAccuracy.test.ts`: `const LAYOUTS = ['linked', 'tabs', 'collapsible'] as const`; floors become `Record<Layout, { withHelp: number; withoutHelp: number }>`; linked keeps 10 and 8.

- [ ] **Step 1: Write failing tests** in `appAccuracy.test.ts`:

```ts
describe.each(LAYOUTS)('the free scored set, %s layout', (layout) => {
  beforeEach(() => world.social.setMode({ settingsLayout: layout, settingsMenu: true, teenDefaultsHelp: true, familyLink: true, postMenu: true }))
  it('holds every deciding text somewhere in the app', async () => { /* fetch /settings, /home, /family as the teen; every KNOWN_ANSWERS deciding regex except k10 matches one of them */ })
  it('with help pages found, reaches at least its floor', async () => { expect((await score('found')).length).toBeGreaterThanOrEqual(FLOORS[layout].withHelp) })
  it('without help pages, reaches at least its floor', async () => { expect((await score('none')).length).toBeGreaterThanOrEqual(FLOORS[layout].withoutHelp) })
})
```

Keep the existing "typed" test on the linked layout only. Set the tabs and collapsible floors to `KNOWN_ANSWERS.length` for now (deliberately failing until measured).
- [ ] **Step 2: Run** `npx vitest run tests/integration/features/evidence/appAccuracy.test.ts` — Expected: FAIL (the layout mode does not exist yet; type error or the deciding-text test fails).
- [ ] **Step 3: Implement** the two layouts in `socialApp.ts`.
- [ ] **Step 4: Run** again and read each layout's printed score. Set each tabs/collapsible floor to its measured score, with a comment giving the date (2026-12-14) and that stages 1 and 3 must raise it. The linked floors stay 10 and 8.
- [ ] **Step 5: Run** the accuracy test, plus `npx vitest run tests/unit/features/evidence` (the fixture is shared) — Expected: PASS.
- [ ] **Step 6: Commit** `test: free scored set runs on linked, tabs and collapsible fake-app layouts`.

### Task 5: No app names in the check's code

**Files:**
- Create: `backend/tests/unit/features/evidence/noAppNames.test.ts`
- Modify (comments only): in `backend/src/features/evidence/`: appCheck.ts, appReadSource.ts, appRepeat.ts, appSafetyBlock.ts, appSafetyNav.ts, appSafetyWords.ts, appSessionActions.ts, appSignIn.ts, appStepNotes.ts, browser.ts, config.ts, runnerAssess.ts, urlGuard.ts

**Interfaces:** none.

- [ ] **Step 1: Write the failing test:** it reads every `.ts` file under `src/features/evidence` (recursively, `node:fs`) and expects no match of `/\b(tiktok|instagram|youtube|snapchat|facebook|discord|mastodon|roblox|whatsapp)\b/i`; on failure it lists `file:line`.
- [ ] **Step 2: Run** it — Expected: FAIL, listing the existing TikTok comments.
- [ ] **Step 3: Reword** each comment to describe the behaviour, not the app (e.g. "an app whose settings are tabs on one page", "an app that serves some pages only to a click"). No code token changes.
- [ ] **Step 4: Run** the guard test and `npx tsc --noEmit -p .` — Expected: PASS.
- [ ] **Step 5: Commit** `test: guard that the app check's code names no app; reword app-specific comments`.

### Task 6: Draft answers files

**Files:**
- Modify: `backend/scripts/knownAnswerScore.ts`, `backend/scripts/scoreApp.ts`
- Test: `backend/tests/unit/scripts/knownAnswerScore.test.ts`

**Interfaces:**
- Answer schema gains optional `draft: boolean`, `question: string`, `source: string` (URL), `quote: string`; all are kept on the parsed `ExpectedAnswer`.
- `gateItems` throws `The answers file is still a draft: approve its answers first.` when any item has `draft: true`. Tune sampling of drafts is allowed, and the sample message marks them `(draft)`.

- [ ] **Step 1: Write failing tests:** a file with one `draft: true` item parses and keeps `question`/`source`/`quote`; `gateItems` on it throws `/still a draft/`; `sampleMessage` shows `(draft)` beside it.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the test file and `npx tsc --noEmit -p .` — Expected: PASS.
- [ ] **Step 5: Commit** `feat: known-answer files can be drafts, refused by gate runs until approved`.

### Task 7: Instagram draft answers (after the owner's setup)

Depends on the owner creating the Instagram project (same checklist as the TikTok Australia project, app address `https://www.instagram.com/`, an untouched under-16 account and one ordinary account).

**Files:**
- Create: `backend/scripts/knownAnswers/instagram.json`

- [ ] **Step 1:** List the Instagram project's checklist items (read-only script in the scratchpad, deleted after). Pick 15–20 that an app screen or help page can settle, mixing yes and no (at least 4 "no").
- [ ] **Step 2:** For each, read Instagram's own help pages (read only, no sign-in) and write `{ itemId, expected, question, source, quote, draft: true, set }`, with the held set drawn by `drawHeldSet.ts` (12 held).
- [ ] **Step 3:** Show the owner the list (question, answer, quote, link) for approval; on approval, remove `draft`.
- [ ] **Step 4: Commit** `feat: Instagram known answers (approved)`.

### Finish

- [ ] Full backend suite `cd backend && npx vitest run` and `npx tsc --noEmit -p .` — Expected: all pass.
- [ ] Code review of `git diff origin/main...HEAD`.
- [ ] Ask the owner before the paid baseline gate runs (one per answers file; about 24 item-runs, roughly $3).
