# Rewritten Editions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** List a PDF with under 15% shared text as "Maybe a rewritten version" when its name says that it is a newer edition.

**Architecture:** The name and the language decide, next to the shared text. The case is stored as the flag `unsure` with a share under `DIFFERENT_BELOW`, which `unsure` never has otherwise, so there is no database change. Backend: `backend/src/features/guidelineTracking/`. Frontend: `frontend/src/features/guidelineTracking/`.

**Tech Stack:** TypeScript, Express, React, vitest, Playwright.

**Spec:** the approved plain-language plan of 1 January 2027 ("an almost completely rewritten guideline is no longer missed").

## Global Constraints
- No database migration, no push, no AI call.
- The folder month of an address never counts as a newer edition.
- Limits: shared text under 0.15; top 50 words; at least 0.3 of them shared (15 of 50).
- A PDF at the followed address keeps its label "Different document": it is listed anyway.
- A turned-down text stays turned down.

## Review Focus
- A translation with the file name of the new edition: stays hidden.
- A letter that quotes the guideline's number and year: stays hidden.
- The tracked PDF is gone, and the page lists only a letter: the letter is not "rewritten".
- A newer draft: stays hidden.
- A saved version in two languages (one each): the same language as any of them is enough.

### Task 1: What the name says (`documentLinks.ts`)
**Produces:** `isNewerByName(link: DocumentLink, tracked: DocumentLink): boolean`
- [ ] Tests in `documentLinks.test.ts`; see them fail
- [ ] `isNamedAlike`, and not a draft, and: both versions known and newer, or version 2 or later while the tracked one names none, or both years known and newer
- [ ] Tests pass; commit

### Task 2: Language and judgement (`sameDocument.ts`, `versionShelf.ts`)
**Produces:** `isSameLanguage(saved: readonly string[], found: readonly string[]): boolean`; `judgeDocument({ share, backShare, isOlder, mayBeRewritten?: boolean })`; `isRewritten({ flag, share, backShare }): boolean`; `Measured = Shares & { isSameLanguage: boolean }`, returned by `Measure`
- [ ] Tests in `sameDocument.test.ts`; see them fail
- [ ] Words shared between the two lists of most used words, divided by the shorter list's length; an empty text is never the same language
- [ ] `measure` is true for the language when it fits any version. Callers that save a row must not write `isSameLanguage` to the database
- [ ] Tests pass; commit

### Task 3: The list and the notice (`foundPdfs.ts`, `followUp.ts`, `tracker.ts` types)
**Consumes:** Tasks 1 and 2
- [ ] Tests in `otherEditions.test.ts` and `followUp.test.ts`; see them fail
- [ ] `readOne` gets `replacement`; `mayBeRewritten = isSameLanguage && !draft && (isNewerByName || is the replacement)`
- [ ] `FoundNews['best']` also has `backShare`, so that the notice can tell this case apart
- [ ] Tests pass; commit

### Task 4: The label (`format.ts`)
- [ ] Tests in `format.test.ts` and `FoundPdfs.test.tsx`; see them fail
- [ ] `foundTone` also takes `share` and `backShare`
- [ ] Tests pass; commit

### Task 5: Checks
- [ ] Real EDPB page, reading only, with the Romanian PDF measured; practice browser flow at 390, 768 and 1280 px; code review; completion report
