# Other Editions At The Start: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** When tracking of a page starts, the other PDFs of that page that may be the same guideline are read, labelled and offered to the admin.

**Architecture:** `foundPdfs.start` adds the likely PDFs as `waiting` and reads them with the existing `readWaiting`, under smaller limits. Link names come from closed sections too.

**Tech Stack:** TypeScript, Playwright page reader, vitest, React.

**Spec:** the approved plain-language plan of 1 January 2027 (limits below are copied from it).

## Global Constraints
- At most 5 PDFs, most alike name first; after 20 seconds no new one is started.
- Only PDFs of the typed page (no `foundOn`) on the same host as the chosen PDF. All others stay `seen_before`.
- No notice at the start. No database change, no AI.
- PDFs already decided on keep their status.
- A failure of this reading never stops the tracking.
- Files keep CRLF.

## Review Focus
- The first version could not be saved (scan): nothing to compare with, so nothing is read; the PDFs wait, unread.
- Same text at a second address: not offered.
- Same page tracked again: unread `seen_before` rows are offered; `dismissed` and `used` rows are not touched.
- A PDF that does not open: "Could not be read", tracking is saved.
- A link whose text is only spaces or whose first occurrence has no text.

### Task 1: link names
**Files:** `webDocument.ts` (READ_FACTS), `documentLinks.ts` (`findDocuments`); tests `documentLinks.test.ts`, the page reader's test.
- [ ] Failing tests: closed `<details>` and `display:none` links give their title; visible text wins; a later link names an address whose first link has no text; the first text is kept otherwise; file name when no link has text.
- [ ] `READ_FACTS`: `innerText || aria-label || title || textContent`, whitespace joined. `findDocuments`: one entry per address in page order, label from its first link with text.
- [ ] Tests pass; commit.

### Task 2: read at the start
**Files:** `foundPdfs.ts`, `tracker.ts:307-312`; test `foundPdfs.test.ts`.
**Interfaces:** `start(source: Followed, documents: readonly DocumentLink[]): Promise<void>`; `readWaiting(source, documents, limits: { max: number; forMs: number })`; constants `START_MAX_READ = 5`, `START_READ_FOR_MS = 20_000`.
- [ ] Failing tests from the approved test list.
- [ ] `start`: rank with `rankDocuments(own, tracked).others`, take 5; add those as `waiting`, the rest as `seen_before`; rows that are `seen_before` and unread become `waiting`; read only when a version exists.
- [ ] Tests pass; commit.

### Task 3: the dialog's text
**Files:** `TrackDialog.tsx:29`; test `FoundPdfs.test.tsx:105`.
- [ ] For a PDF chosen on a page: "Saving the document and looking at the other PDFs on this page. A large one from a slow website can take a few minutes." For a single file or a page: today's text.
- [ ] Tests pass; commit.

### Task 4: check
- [ ] Targeted tests, types, code review, real EDPB page with the app's reader (read only), browser flow at 390, 768 and 1280 px on a practice server, completion report. Full suites once, only before going live. Push only after the user's yes.
