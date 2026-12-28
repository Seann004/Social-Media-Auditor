# Two-step extraction Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the Full document extraction into requirements first (Claude reads the document), then one check per requirement (Claude reads only the list). Code copies section, reference, quote and level from the requirement, and reports coverage.

**Architecture:** A new `requirements.ts` sends the first request and reads its list. `extractWholeDocument` chains requirements → checks → the existing review → shaping. `coverage.ts` matches checks to requirements, and the result goes into the quality report. The frontend panel gets a Requirements row, and the estimate gets a step-one share.

**Tech Stack:** TypeScript, Express, Zod, @anthropic-ai/sdk (streamed), Vitest with the fake Claude server (`backend/tests/helpers/fakeClaudeStream.ts`), React + Testing Library.

**Spec:** the approved plan at `C:\Users\den51\.claude\plans\spicy-moseying-biscuit-of-dca88e00-1b06-4143-828c-1435d9a3c95a.md`.

## Global Constraints

- **No guideline, company or platform named** in any prompt. CHECK_DEFINITION and FACT_DEFINITIONS are reused word for word.
- **Model:** `DEFAULT_CLAUDE_MODEL`, with `betas: [FALLBACK_BETA]` and `fallbacks: 'default'` on every request. Streamed. Each request is recorded with `recordAiUsage('extraction', answeredBy, …)`.
- **Step one:** effort `'medium'`, max tokens 64_000, timeout 20 minutes.
- **Step two:** the existing WHOLE_DOCUMENT settings.
- **Failure reasons stay** `credit | rate | declined | cut_short | unreadable | failed`. A failure in step one or two fails the job; a failure in the review keeps the draft, as today.
- **No mutation:** new objects only.

## Review Focus

1. **Step one returns no requirements:** fail as `unreadable`. Make no further requests.
2. **A check names an unknown id, or none:** drop it and count it in `droppedItems`.
3. **Two checks for one requirement, or a review split:** keep both. Coverage lists the id under "more than one".
4. **A requirement with no check:** coverage lists its id and statement, and the panel names it.
5. **A requirement's quote isn't found in the text:** the existing `markUnfoundQuotes` flags it. Several requirements sharing one quote is fine.

---

### Task 1: requirements.ts (step one)

**Files:**
- Create: `backend/src/features/generator/requirements.ts`
- Modify: `backend/src/features/generator/config.ts`
- Test: `backend/tests/unit/features/generator/requirements.test.ts`

**Interfaces:**
- **Produces:**
  - `interface Requirement { id: string; section: string; reference: string; statement: string; level: unknown; verbatimClauseText: string }`
  - `buildRequirementsPrompt(): string`
  - `readRequirements(content: unknown): { requirements: Requirement[]; dropped: number }`. Ids are given in code as `R1…Rn`, in reply order. It throws `WholeDocumentError('unreadable')` when there is no `requirements` array.
  - `listRequirements(input: { apiKey; text; model; signal? }, deps): Promise<{ requirements; dropped; inputTokens; outputTokens; answeredBy }>`
- **Config:** `REQUIREMENTS_EFFORT`, `REQUIREMENTS_MAX_TOKENS = 64_000`, `REQUIREMENTS_TIMEOUT_MS = 20 * 60_000`.
- **Moving shared code:** `WholeDocumentError` and `toFailure` move to a small `failure.ts` so both files share them. `wholeDocument.ts` re-exports `WholeDocumentError` and `FailureReason`.

**Prompt content (pinned by tests):**
- "one requirement" means one thing the service must or should do, tested by one verdict at one place;
- "A sentence that asks for several things gives several requirements";
- they may share the same passage;
- FACT_DEFINITIONS level line;
- the skip rule;
- the quoted-material rule;
- the JSON shape `{"requirements":[{"section","reference","statement","level","verbatimClauseText"}]}`.

- [ ] Write the tests (see the test plan, section 1). Run them; they fail.
- [ ] Implement. Run them; they pass.

### Task 2: step two in wholeDocument.ts, and the requirement id through the review

**Files:**
- Modify: `backend/src/features/generator/wholeDocument.ts`
- Modify: `backend/src/features/generator/review.ts` (`DraftCheck.requirementId?: string`; `partFrom` copies it)
- Test: `backend/tests/unit/features/generator/wholeDocument.test.ts` (fixtures change to two replies), `review.test.ts`

**Interfaces:**
- **Consumes:** Task 1.
- **`buildWholeDocumentPrompt(platform?)`** now says: you get a numbered list of requirements; write exactly one check for each and name its id.
  - It keeps CHECK_DEFINITION, the evidence and condition guidance, and FACT_DEFINITIONS lines for kind, directHarm and evidenceSource.
  - It drops the section, reference, level and verbatimClauseText fields.
  - JSON shape: `{"checks":[{"requirementId","kind","directHarm","itemName","text","helpText","evidenceSource","answerOptions"}]}`.
- **The user message** is the requirement list as JSON (`id, section, reference, statement, level, passage`), not the document.
- **`readChecks(content, byId)`** builds `DraftCheck[]`. Section, reference, quote and level come from the requirement. It drops checks with an unknown id and counts them.
- **`extractWholeDocument` order:** `listRequirements` → zero requirements gives `unreadable` → checks request → `reviewDrafts` → shape → number → `markUnfoundQuotes` → coverage → quality.
  - `inputTokens` and `outputTokens` are the sum of the three requests.
  - `answeredBy` is the checks request's model.
  - `droppedItems` is the requirements dropped plus the checks dropped.
- **Test helper:** `replies(items)` turns the old item fixtures into a requirements reply plus a checks reply, so the existing tests keep their meaning.

- [ ] Change the fixtures and add the new tests (test plan, section 2). Run them; the new ones fail.
- [ ] Implement. Run all generator tests; they pass.

### Task 3: coverage.ts and the quality report

**Files:**
- Create: `backend/src/features/generator/coverage.ts`
- Modify: `quality.ts`, `wholeDocument.ts` (`GeneratedItem.requirementId?`)
- Test: `backend/tests/unit/features/generator/coverage.test.ts`, `quality` assertions inside `wholeDocument.test.ts`

**Interfaces:**
- `interface RequirementCoverage { found: number; withCheck: number; without: { id: string; statement: string }[]; several: string[] }`
- `matchCoverage(requirements: readonly Requirement[], items: readonly { requirementId?: string }[]): RequirementCoverage`
- `QualityReport.requirements?: RequirementCoverage`. `buildQualityReport(items, text, coverage?)` adds it when given.

- [ ] Tests (test plan, section 3): red, then green.

### Task 4: the frontend row and the estimate

**Files:**
- Modify: `frontend/src/features/generator/wholeDocumentApi.ts`, `components/QualityReport.tsx`
- Test: the existing frontend tests for these two files.

**Interfaces:**
- **The type:** `QualityReport.requirements?` has the same shape as the backend.
- **The row:**
  - label "Requirements";
  - when all are covered: value "{found} found · {withCheck} with a check", tick;
  - when some are missing: "{found} found · {n} without a check ({ids, up to 6, …})", amber;
  - no row when the field is missing.
- **`estimateWholeDocumentCost`:**
  - adds a step-one reply of 25% of the input tokens;
  - the checks request reads that reply plus the prompt, and writes the same share as today's first reply;
  - the review is unchanged;
  - the info route's prices are reused.

- [ ] Tests: red, then green. Run the frontend generator tests and `tsc`.

### Task 5: verification

- [ ] Backend generator unit and integration tests; type checks for both apps.
- [ ] Browser check on the local copy with a fake Claude: the estimate, the run, the Requirements row (all covered, and one missing), and saving.
- [ ] Paid runs (ask first, about $4) and the blind review, as in the approved plan, section 6.
