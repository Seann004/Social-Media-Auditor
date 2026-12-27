# Direct-harm definition Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give "direct harm" one narrow meaning (the failure itself is the exposure) that the extraction, the review pass and the blind reviewers all read the same way.

**Architecture:** The wording lives once in `FACT_DEFINITIONS` (`backend/src/features/generator/definition.ts`), which both `buildWholeDocumentPrompt` and `buildReviewPrompt` already spread in. The review prompt gets one line asking it to test direct harm on every check. Severity stays computed in code by `severityFor`.

**Tech Stack:** TypeScript, Express backend, vitest with the fake Claude stream helper.

**Spec:** the approved plain-language plan at C:\Users\den51\.claude\plans\spicy-moseying-biscuit-of-dca88e00-1b06-4143-828c-1435d9a3c95a.md (approved 27 Dec 2026).

## Global Constraints

- The definition names no guideline, company or platform (ICO, EDPB, GDPR, eSafety, ONSA, TikTok).
- The meaning chosen by the user: direct harm only when the failure itself puts the child in front of other people or content, or makes their location visible to others. Missing or weak safeguards (detection, reporting, moderation, enforcement, response) and the provider's own collection, use or sharing of data are not direct harm.
- The reply shape of both requests is unchanged.
- No frontend change.

## Review Focus

- A check about bullying by other users (contact) must still read as direct harm: the wording names contact by others, which covers it.
- A check about age assurance (letting under-age children in) is not named in either list. The test applies: the failure itself does not show the child to anyone, so it is false. This is accepted as the user's chosen meaning.
- The first request and the review must still contain each definition line word for word (pinned by tests in Task 1).

---

### Task 1: The new direct-harm wording, and the review checks it on every check

**Files:**
- Modify: `backend/src/features/generator/definition.ts` (the directHarm line of `FACT_DEFINITIONS`)
- Modify: `backend/src/features/generator/review.ts` (one line of `buildReviewPrompt`)
- Create: `backend/tests/unit/features/generator/definition.test.ts`
- Modify: `backend/tests/unit/features/generator/review.test.ts`, `backend/tests/unit/features/generator/wholeDocument.test.ts`

**Interfaces:**
- Consumes: `CHECK_DEFINITION`, `FACT_DEFINITIONS` (`readonly string[]`), `buildReviewPrompt(): string`, `buildWholeDocumentPrompt(platform?)` through `extractWholeDocument`.
- Produces: no new names.

- [ ] **Step 1: Write the failing tests**
  - `definition.test.ts` › "defines direct harm as the exposure itself": the directHarm line contains `the failure itself`, `contact`, `harmful or age-inappropriate content`, `location visible to others`; contains `safeguard` with `detection`, `reporting`, `moderation`, `enforcement`; contains `own collection, use or sharing of data`; ends saying both are false.
  - `definition.test.ts` › "names no guideline, company or platform": no line of either list contains ICO, EDPB, GDPR, eSafety, ONSA, TikTok.
  - `review.test.ts` › "asks to test the direct harm of every check": the prompt contains `Test the directHarm of every check against its definition`.
  - `wholeDocument.test.ts` › "holds the fact definitions word for word": the system prompt (stringified) contains each `FACT_DEFINITIONS` line, JSON-escaped.
- [ ] **Step 2: Run them and see them fail**
  `npx vitest run tests/unit/features/generator/definition.test.ts tests/unit/features/generator/review.test.ts tests/unit/features/generator/wholeDocument.test.ts`. Expected: the definition and review tests fail; the word-for-word test passes already (it pins existing behaviour).
- [ ] **Step 3: Write the new directHarm line and the review line**
  directHarm: `- directHarm: true only when the failure itself puts a child in front of other people or content: the service shows the child to people they do not know, lets others contact or bully them, shows them harmful or age-inappropriate content, or makes their location visible to others. A missing or weak safeguard that would find, report, moderate or respond to harm (detection tools, reporting tools, moderation, enforcement, response times) is not direct harm, and neither is the provider's own collection, use or sharing of data (for example for advertising or with third parties); for both, directHarm is false;`
  Review line, added after "Go through every check…": `- Test the directHarm of every check against its definition, and give the corrected value when it is wrong.` The existing line about wrong level or directHarm stays.
- [ ] **Step 4: Run the generator tests and the type check**
  `npx vitest run tests/unit/features/generator tests/integration/features/generator` and `npx tsc --noEmit`. Expected: all pass, exit 0.
- [ ] **Step 5: Update the reviewers' definition.md** (scratchpad review folder) with the same directHarm wording in "How severity is decided". Not in the repo.
- [ ] **Step 6: Commit only when the user asks.**
