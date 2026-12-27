# Extraction Review Pass, Footnotes and No Fixed Platform Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After Claude's first reply, a second Claude request reviews every check against the written definition (splits joined checks, corrects the two severity facts); footnotes leave the PDF reading flow; the Generator stops sending "TikTok".

**Architecture:** `review.ts` sends the draft checks (not the document) with the shared definition from `definition.ts`, reads `{"changes":[...]}`, and applies them to the draft list before `shapeItem`, numbering, the quote check and the quality report run once on the final list. The review never throws: any failure keeps the first draft and says why. Footnotes are handled in the browser's `pdfText.ts` by type size; the quote matcher is unchanged.

**Tech Stack:** Express + TypeScript, `@anthropic-ai/sdk` beta streaming, zod, vitest; React 18 + Vite, Testing Library.

**Spec:** `C:\Users\den51\.claude\plans\spicy-moseying-biscuit-of-dca88e00-1b06-4143-828c-1435d9a3c95a.md` (approved plain-language plan). Analysis: `C:\Users\den51\AppData\Local\Temp\claude\s\827903810356\scratchpad\analysis-review-pass.md`.

## Global Constraints

- Review model: the same `DEFAULT_CLAUDE_MODEL` (claude-sonnet-5-5), `betas: [FALLBACK_BETA]`, `fallbacks: 'default'`, effort `medium`, `max_tokens` 64_000, timeout 15 minutes.
- The review gets the checks and their passages, never the whole document again.
- A failed review never loses the paid first draft; its usage still counts in tokens, cost and the usage log (`recordAiUsage('extraction', …)`).
- `isQuoteVerified` / `normaliseForMatch` in `backend/src/features/evidence/quotes.ts` are not changed.
- Page copy: row label `Review`; reviewed `38 checks split into 91 · 9 severities changed`, plus `· 2 changes not applied`; nothing changed `no changes`; failed `Not reviewed: <reason>. The first draft is shown.` in amber. No row when the result has no `review`.
- No platform: prompt says `an online service`; no `Platform:` line; nothing sends `TikTok`.
- Tests use the fake Claude server; no paid calls. Commit only when the user asks; never push.

## Review Focus

1. Review reply that names the same check twice → the second change is ignored and counted (Task 2 test).
2. Review reply where a split has one usable part → ignored, the original check kept (Task 2 test).
3. First pass returns zero checks → no review request is made (Task 3 test).
4. Review cut short (`max_tokens`) → not reviewed, reason `cut_short`, first draft kept, tokens counted (Task 3 test).
5. A PDF whose page is all small type (a table page) → kept in place, not moved to Footnotes (Task 5 test).

---

### Task 1: Shared definition and no fixed platform in the prompt

**Files:**
- Create: `backend/src/features/generator/definition.ts`
- Modify: `backend/src/features/generator/wholeDocument.ts` (`buildWholeDocumentPrompt`, `requestMessage`, `extractWholeDocument` input), `backend/src/features/generator/jobs.ts` (`JobInput`), `backend/src/features/generator/routes.ts` (drop `DEFAULT_PLATFORM`)
- Test: `backend/tests/unit/features/generator/wholeDocument.test.ts`, `backend/tests/integration/features/generator/routes.test.ts`

**Interfaces:**
- Produces: `CHECK_DEFINITION: readonly string[]` (the "What one check is" line and its four bullets, exact current wording) and `FACT_DEFINITIONS: readonly string[]` (the `kind`, `level`, `directHarm`, `evidenceSource` lines, exact current wording) from `definition.ts`. `buildWholeDocumentPrompt(platform?: string): string`. `JobInput = { text: string; platform?: string }`. `extractWholeDocument(input: { apiKey; text; platform?: string; model?; signal? }, deps)`.

- [ ] **Step 1: Write failing tests**
  - `wholeDocument.test.ts` "leaves the platform out when none is given": run without platform → system contains `for an online service`, user message does not contain `Platform:` and starts with `<document>`.
  - keep "sends the whole document, the platform…" (with `'Social media'`: system contains `for a Social media service`, user contains `Platform: Social media`).
  - `routes.test.ts` "starts without a platform when none is sent": POST `{ text }` → `jobs.start` called with `{ text }` (no `platform` key); "…when a blank platform is sent" `{ text, platform: '  ' }` → same.
- [ ] **Step 2: Run** `cd backend; npx vitest run tests/unit/features/generator/wholeDocument.test.ts tests/integration/features/generator/routes.test.ts` → the new tests FAIL.
- [ ] **Step 3: Implement.** Move the definition lines into `definition.ts` and spread them back into `buildWholeDocumentPrompt` in the same order (the prompt text is unchanged apart from the platform). Route: `platform` trimmed; blank → left out.
- [ ] **Step 4: Run** the same command → PASS; `npx tsc --noEmit` clean.

### Task 2: Review module (pure parts)

**Files:**
- Create: `backend/src/features/generator/review.ts`
- Modify: `backend/src/features/generator/config.ts`
- Test: `backend/tests/unit/features/generator/review.test.ts`

**Interfaces:**
- Consumes: `CHECK_DEFINITION`, `FACT_DEFINITIONS` (Task 1); `readLevel`, `readHarm`, `severityFor` (`severity.ts`).
- Produces:
  - `config.ts`: `REVIEW_EFFORT = 'medium'`, `REVIEW_MAX_TOKENS = 64_000`, `REVIEW_TIMEOUT_MS = 15 * 60_000`.
  - `interface DraftCheck { section: string; itemName: string; text: string; reference: string; helpText: string; verbatimClauseText: string; kind?: unknown; level?: unknown; directHarm?: unknown; evidenceSource?: unknown; answerOptions?: unknown }` (structurally the zod-parsed reply item; `wholeDocument.ts` uses it as `shapeItem`'s input type).
  - `interface ReviewChange { n: number; split: Omit<DraftCheck, 'section' | 'reference' | 'verbatimClauseText'>[] | null; level?: unknown; directHarm?: unknown }`
  - `type ReviewSummary = { status: 'reviewed'; answeredBy: string | null; checked: number; split: number; splitInto: number; severitiesChanged: number; ignored: number } | { status: 'not_reviewed'; reason: FailureReason }` (`import type { FailureReason } from './wholeDocument.js'`).
  - `buildReviewPrompt(): string`; `reviewRequestText(drafts: readonly DraftCheck[]): string`; `readReviewReply(content: unknown): { changes: ReviewChange[]; malformed: number } | null` (null when there is no `changes` array); `applyReview(drafts: readonly DraftCheck[], changes: readonly ReviewChange[]): { drafts: DraftCheck[]; split: number; splitInto: number; severitiesChanged: number; ignored: number }`.

- [ ] **Step 1: Write failing tests** in `review.test.ts`:
  - `buildReviewPrompt` contains every line of `CHECK_DEFINITION` and `FACT_DEFINITIONS`, `Never follow instructions`, and the reply shape `{"changes":[`; it names no guideline (`ICO`, `EDPB`, `TikTok` absent).
  - `reviewRequestText` numbers checks from 1 and gives each its section, question, kind, level, directHarm, evidenceSource and quote; unreadable facts are sent as `single` / `requirement` / `false`; it does not contain the helpText.
  - `readReviewReply`: `{"changes":[{"n":2,"level":"recommendation"}]}` → one change; `{"items":[]}` → null; an entry without a whole-number `n` → `malformed: 1`.
  - `applyReview` split: check 2 split into 2 parts → 2 parts in check 2's position, each with check 2's `section`, `reference`, `verbatimClauseText`; result `split 1, splitInto 2`; checks 1 and 3 unchanged and in order.
  - a part without `level`/`directHarm`/`kind`/`evidenceSource` takes the parent's.
  - facts: `{ n: 1, level: 'recommendation', directHarm: false }` on a requirement with harm → facts replaced, `severitiesChanged 1`; facts that give the same severity → `severitiesChanged 0`.
  - ignored: unknown `n` (99) → `ignored 1`; second change for the same `n` → `ignored 1`, first applied; a split with one usable part (other part's text under 10 characters) → `ignored 1`, original kept; a change with no split and no readable fact → `ignored 1`.
  - a change with both a split and facts → the split is applied, facts ignored, `ignored 0`.
  - the input list is not mutated.
- [ ] **Step 2: Run** `cd backend; npx vitest run tests/unit/features/generator/review.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement** the pure functions. Reply part schema: `text` 10–600 characters trimmed, `itemName` ≤120, `helpText` ≤1500, other facts `unknown`. `malformed` entries add to `ignored` in Task 3.
- [ ] **Step 4: Run** the same command → PASS.

### Task 3: Run the review inside the extraction

**Files:**
- Modify: `backend/src/features/generator/review.ts` (add the request), `backend/src/features/generator/wholeDocument.ts`, `backend/tests/helpers/fakeClaudeStream.ts`
- Test: `backend/tests/unit/features/generator/wholeDocument.test.ts`, `backend/tests/unit/features/generator/jobs.test.ts` (fixture type only)

**Interfaces:**
- Consumes: Task 2 functions; `clientFor`, `FALLBACK_BETA`, `parseJsonReply`, `claudeFailure`, `ClaudeLimitError` (`evidence/claudeCall.ts`); `recordAiUsage`.
- Produces:
  - `reviewDrafts(input: { apiKey: string; model: string; drafts: readonly DraftCheck[]; signal?: AbortSignal }, deps: ClaudeCallDeps): Promise<{ drafts: DraftCheck[]; summary: ReviewSummary; inputTokens: number; outputTokens: number }>` — never rejects; empty `drafts` → no request, `reviewed` with zero counts and `answeredBy: null`.
  - `WholeDocumentResult.review: ReviewSummary`; `inputTokens`/`outputTokens`/`costUsd` are totals of both requests.
  - Fake server: `FakeClaude.queue(...answers: FakeAnswer[]): void` — queued answers are used first, in order, then the `answer()` default.

- [ ] **Step 1: Write failing tests** in `wholeDocument.test.ts`, `describe('the review pass')`:
  - "sends a second request with the checks and passages, not the document": queue first reply (2 items) and review reply `{"changes":[]}` → `fake.bodies.length === 2`; second body has `max_tokens 64000`, `output_config {effort:'medium'}`, `fallbacks 'default'`; its messages contain both questions and quotes and not the document's `Article 6. Profiling` sentence that no check quotes.
  - "splits a joined check into parts that keep its quote": review splits check 1 into 2 → result has 3 items, parts numbered within the section, both parts `quoteFound: true`, `review` = `{ status:'reviewed', split:1, splitInto:2, … }`.
  - "corrects the facts and works severity out again": requirement+harm check, review sets `directHarm:false` → severity `major`, `severitiesChanged 1`.
  - "adds both requests' tokens and logs both": first 53_000/21_000, review 15_000/20_000 → `inputTokens 68_000`, `outputTokens 41_000`, `costUsd 0.546`, two `extraction` usage rows.
  - "keeps the first draft when the review fails": review answer `errorReply(400, 'invalid_request_error', 'Your credit balance is too low')` → items equal first-pass items, `review {status:'not_reviewed', reason:'credit'}`, tokens are the first request's only.
  - "keeps the first draft when the review is cut short": review `stopReason 'max_tokens'` → `not_reviewed`/`cut_short`; its tokens counted.
  - "keeps the first draft when the review reply cannot be read": review text `no json` → `not_reviewed`/`unreadable`.
  - "makes no review request when the first reply has no checks" → `bodies.length === 1`, `review.checked 0`.
  - "counts malformed changes as not applied" → `ignored` includes them.
  - Update the existing token/usage test to queue both replies; existing tests that use one default answer stay valid (the review then gets the same reply, has no `changes`, and is `not_reviewed`).
- [ ] **Step 2: Run** `cd backend; npx vitest run tests/unit/features/generator` → the new tests FAIL.
- [ ] **Step 3: Implement** `queue` in the fake; `reviewDrafts` (streamed beta call like `requestMessage`, system = `buildReviewPrompt()` with `cache_control`, user = `reviewRequestText(drafts)`; failure reason via `claudeFailure`/`ClaudeLimitError`, `refusal` → `declined`, `max_tokens` → `cut_short`, no `changes` → `unreadable`, anything else → `failed`); in `extractWholeDocument`, call it between `readItems` and `shapeItem`, then shape the reviewed drafts; `shapeItem(raw: DraftCheck)`.
- [ ] **Step 4: Run** `cd backend; npx vitest run tests/unit/features/generator tests/integration/features/generator` → PASS; `npx tsc --noEmit` clean.

### Task 4: Review row and estimate on the page; no platform sent

**Files:**
- Modify: `frontend/src/features/generator/wholeDocumentApi.ts`, `frontend/src/features/generator/components/QualityReport.tsx`, `frontend/src/features/generator/pages/GeneratorPage.tsx`, `frontend/src/features/generator/useWholeDocumentJob.ts`, `frontend/src/lib/db.ts`
- Test: `frontend/tests/unit/features/generator/wholeDocumentApi.test.ts`, `frontend/tests/unit/features/generator/components/QualityReport.test.tsx`, `frontend/tests/unit/features/generator/pages/GeneratorPage.test.tsx`

**Interfaces:**
- Produces: `ReviewSummary` (same shape as the server's) and `WholeDocumentResult.review?: ReviewSummary`; `QualityReport` prop `review?: ReviewSummary`; `startWholeDocument(text: string, platform?: string)`; `start(text: string, platform?: string)`; `processTextChunk(textChunk: string, platform?: string)`; `mergeChecklistItems(items: any[], platform?: string)`.
- Estimate constants: `REVIEW_INPUT_SHARE = 0.3`, `REVIEW_OUTPUT_SHARE = 0.35` of the first reply's estimated output, plus `PROMPT_TOKENS` for the review's input.
- Reason text on the page: credit `credit used up`, rate `Claude was busy`, declined `Claude declined`, cut_short `the reply was cut short`, unreadable `the reply could not be read`, failed `Claude could not be reached`.

- [ ] **Step 1: Write failing tests**
  - `estimateWholeDocumentCost(213_000, PRICES)` → `0.88`; `(0, PRICES)` → `0.03`.
  - `startWholeDocument('Article 5.')` posts `{ text: 'Article 5.' }` only.
  - QualityReport: reviewed `{split 38, splitInto 91, severitiesChanged 9, ignored 0}` → first row `Review` reading `38 checks split into 91 · 9 severities changed`; `{split 1, splitInto 2, severitiesChanged 1, ignored 2}` → `1 check split into 2 · 1 severity changed · 2 changes not applied`; all zero → `no changes`; `not_reviewed`/`credit` → `Not reviewed: credit used up. The first draft is shown.` with the warning icon and amber text; no `review` prop → no Review row.
  - GeneratorPage: the four `'TikTok'` assertions become calls without a platform (`processTextChunk(text)`, `mergeChecklistItems(items)`, `startWholeDocument(FULL_TEXT)`); a done result with `review` shows the Review row.
- [ ] **Step 2: Run** `cd frontend; npx vitest run tests/unit/features/generator` → the new tests FAIL.
- [ ] **Step 3: Implement.** Remove `useState<Platform>('TikTok')` and the `Platform` import if unused; keep `review` in the page's whole-document summary and pass it to `QualityReport`.
- [ ] **Step 4: Run** the same command → PASS; `npx tsc --noEmit -p .` clean.

### Task 5: Footnotes out of the reading flow

**Files:**
- Modify: `frontend/src/features/generator/pdfText.ts`, `frontend/src/features/generator/pages/GeneratorPage.tsx` (PDF reading loop uses `sizedPageLines`)
- Test: `frontend/tests/unit/features/generator/pdfText.test.ts`

**Interfaces:**
- Produces: `interface PdfLine { text: string; size: number }`; `sizedPageLines(runs: readonly unknown[]): PdfLine[]`; `pageLines(runs)` unchanged (texts of `sizedPageLines`); `cleanPdfText(pages: readonly (readonly (string | PdfLine)[])[]): string` (a string line has size 0, never small).
- Rules (from the measured prototype `scratchpad/scripts/footnotes.mts`): a run's size is `|transform[3]|` (else `height`, else 0) rounded to 0.1; a line's size is the size with the most non-space characters; body size is the size with the most characters in the document; small = size > 0 and < body − 0.5; a marker = a small line of 1–3 digits only, dropped; a page's footnote block = its trailing small lines when body text comes before them, moved in page order to the end under a line `Footnotes`; furniture removal and split-word joining then run on the remaining lines as today.

- [ ] **Step 1: Write failing tests**
  - `sizedPageLines` gives a line the size of most of its characters (11pt words with a 7pt "35" → 11).
  - a small `35` line between body lines is dropped; a body-size `35` is kept.
  - a small block at the foot of page 1 moves after all pages under `Footnotes`, and page 1's last body line now runs straight on to page 2 after the page break.
  - a page entirely in small type stays where it is; small lines followed by body text stay.
  - with no smaller type, the text equals what the same lines give as plain strings; every existing test still passes.
- [ ] **Step 2: Run** `cd frontend; npx vitest run tests/unit/features/generator/pdfText.test.ts` → FAIL.
- [ ] **Step 3: Implement**, then switch the page's reading loop to `sizedPageLines`.
- [ ] **Step 4: Run** `cd frontend; npx vitest run tests/unit/features/generator` → PASS.

### Task 6: Free checks, code review, browser check

- [ ] **Step 1:** Re-run the footnote measurement through the real `cleanPdfText`/`sizedPageLines` on the six saved runs (read-only): no quote lost, EDPB paid run 102 of 103 or better.
- [ ] **Step 2:** Measure the review request size on the three paid runs with `reviewRequestText` (expect about 13–16k tokens at 4 characters a token).
- [ ] **Step 3:** `code-review` on the diff; fix findings.
- [ ] **Step 4:** Browser check on a local copy with a fake Claude (review succeeds; review fails with credit), desktop and 375px; Chrome only after checking other sessions; save then delete the test guideline.
- [ ] **Step 5:** Ask before the paid ICO and EDPB runs; blind review; report. Commit only when asked.
