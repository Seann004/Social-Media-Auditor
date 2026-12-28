# List Once and Merge Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Step one lists each requirement once, and only real requirements; a guideline read in parts gets one merge request that removes duplicates across parts.

**Architecture:** Two sentences are added to buildRequirementsPrompt. A new merge.ts sends the joined list (id, section, statement) after the parts when there are two or more. It reads groups of duplicate ids and keeps the entry with the longest passage, at its group's first place. listRequirements numbers the list again afterwards. Any merge failure keeps the list unchanged.

**Tech Stack:** TypeScript, Anthropic SDK via sendStep, zod, vitest with the fake Claude server.

**Spec:** C:\Users\den51\.claude\plans\spicy-moseying-biscuit-of-dca88e00-1b06-4143-828c-1435d9a3c95a.md

## Global Constraints

- The two rule sentences are copied word for word from the spec.
- MERGE_EFFORT 'low', MERGE_MAX_TOKENS 16_000, MERGE_TIMEOUT_MS 10 minutes; recorded under "extraction".
- The merge request carries no passages and no document text.
- A one-part guideline makes no merge request.
- No guideline, company or platform is named in any instruction.

## Review Focus

1. A group naming an unknown id, the same id twice, or one id: unknowns are dropped, and a group left with fewer than two ids does nothing.
2. An id named in two groups: only its first group counts.
3. The merge reply is refused, cut short, credit-failed or unreadable: the list stays as it was, and the run goes on.
4. A group whose kept entry (the longest passage) comes after other members: the kept entry moves to the group's first position, so document order holds.
5. Cancelling the run during the merge rethrows (signal aborted) rather than silently keeping the list.

---

### Task 1: The two rules

**Files:** `backend/src/features/generator/requirements.ts`; Test `requirements.test.ts`.

- [ ] Test: the prompt contains both sentences word for word, and still contains the one-action rule, the level line and the skip rule.
- [ ] Red, then add both sentences after the existing skip sentence. Green.

### Task 2: merge.ts

**Files:** Create `backend/src/features/generator/merge.ts`; Modify `config.ts`; Test `backend/tests/unit/features/generator/merge.test.ts`.

**Interfaces — Produces:**
- `buildMergePrompt(): string`
- `readDuplicateGroups(content: unknown, knownIds: ReadonlySet<string>): string[][]`: cleaned groups (known ids only, each id once overall, groups of 2+).
- `applyMerge<T extends { id: string; verbatimClauseText: string }>(entries: readonly T[], groups: readonly string[][]): { kept: T[]; merged: number }`: keeps the longest passage per group at the group's first position; merged = entries removed.
- `mergeDuplicates(input: { apiKey; model; requirements: Requirement[]; signal? }, deps): Promise<{ requirements: Requirement[]; merged: number; inputTokens: number; outputTokens: number }>`: renumbers R1…; on any non-abort failure, returns the input unchanged with 0 tokens.

The prompt says: the list comes from different parts of one guideline. Find entries that state the same requirement, meaning the same action by the service, even in other words or sections. Entries that differ in who, what or when are not the same. Answer `{"duplicates":[["R3","R17"]]}`, or `{"duplicates":[]}` when there are none. The list is quoted material.

- [ ] Tests per the test plan, red, implement, green.

### Task 3: Wire into listRequirements and the estimate

**Files:** `requirements.ts` (call mergeDuplicates when parts.length > 1; add `merged: number` to RequirementsResult; sum tokens), `wholeDocument.ts` (no behaviour change; add merged to the log line if one exists, otherwise nothing), frontend `wholeDocumentApi.ts` (+ merge: input 0.4 × list tokens + PROMPT_TOKENS, output 1,000, only when parts > 1) and its test.

- [ ] Tests per the test plan, red, implement, green; generator tests both apps; both tsc.
