# Second Check Account Facts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The second check (claimCheck) is told which test account each quote came from (label, age group, age, untouched), so a default shown on an untouched account of the right age can be confirmed.

**Architecture:** `confirmClaims` in appJudge.ts maps each quote's passageId → passage.pageId → step.accountLabel → account in `JudgeInput.accounts`. A quote with an account is sent to the second check as `{ text, account }`, and any other quote as plain text, as it is today. The SYSTEM_PROMPT gains one rule about untouched accounts.

**Tech Stack:** TypeScript, vitest.

**Spec:** the approved plain-language plan (C:\Users\den51\.claude\plans\jiggly-strolling-popcorn-of-666f866c-0539-44ef-a8ea-3aaa9fce3e98.md).

## Global Constraints

- No other change to the second check's verdict rules or to withdrawnClaim.
- Quotes without an account are sent exactly as now (plain strings), so existing payload tests stay unchanged.
- No real data in tests; fake second check only.

## Review Focus

- A quote whose passageId is null (the AI named a label never sent) gets no account, and nothing breaks.
- A help-page quote: its page is not a step page, so it gets no account.
- An account label on a step that is not in `accounts` (the account was deleted): no account is attached.
- Two accounts with the same page: impossible (each step records its own page), so it is not handled.
- A non-untouched account is still sent with `untouched: false`, and the rule says it never shows a default.

---

### Task 1: claimCheck accepts and sends account facts, with the new rule

**Files:**
- Modify: `backend/src/features/evidence/claimCheck.ts`
- Test: `backend/tests/unit/features/evidence/claimCheck.test.ts`

**Interfaces:**
- Produces: `export interface QuoteAccount { label: string; ageGroup: AgeGroup; age: number | null; untouched: boolean }` and `export interface AccountQuote { text: string; account: QuoteAccount }`; `ClaimCheckInput.quotes: (string | AccountQuote)[]`.

- [ ] Test `sends a quote's account with it, and plain text for a quote without one`: the user JSON `quotes` is `[{ text: 'Private account [on]', account: { label: 'Teen 15', ageGroup: 'under_18', age: 15, untouched: true } }, 'Help text']`.
- [ ] Test `cuts an account quote's text to 600 characters like any other`.
- [ ] Test `the instructions say an untouched account's setting shows the default for its age group only`: system contains `untouched` and `default`, and the sentence that an account not marked untouched never shows a default.
- [ ] Run, expect FAIL; implement; run, expect PASS.

### Task 2: confirmClaims attaches each quote's account

**Files:**
- Modify: `backend/src/features/evidence/appJudge.ts` (`confirmClaims`, `judgeItem`, new `quoteAccountsOf`)
- Test: `backend/tests/unit/features/evidence/appJudge.test.ts` (describe 'judgeItem: the second check of a claim')

**Interfaces:**
- Consumes: Task 1's `AccountQuote`, `QuoteAccount`.
- `confirmClaims(ctx, item, results, meter, accountOf: (passageId: string | null) => QuoteAccount | undefined)`.

- [ ] Test `a quote from an untouched teen's step page reaches the second check with that account`: the verify spy receives `quotes[0]` = `{ text: 'Your account is private.', account: { label: 'Teen 15', ageGroup: 'under_18', age: 15, untouched: true } }`, with `accounts: [{ ...TEEN, untouched: true }]`.
- [ ] Test `a help-page quote reaches the second check as plain text`.
- [ ] Test `a quote naming no sent passage, or a step whose account is not in the run, is plain text`.
- [ ] Run, expect FAIL; implement; run, expect PASS; then the full backend suite and `npx tsc --noEmit`.
- [ ] Commit: `feat: second check is told which test account a quote came from`.
