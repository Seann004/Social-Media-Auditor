# A Changed PDF Waits For The Admin: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (inline, one fresh reviewer at the end).

**Goal:** A check never saves a new version by itself once a guideline has one; a changed file at the tracked address is listed and an admin chooses.

**Architecture:** `judgeChange` in `tracker.ts` always goes through the existing `pdfs.hold` when versions exist. `useFound(..., 'newest')` may save a text again when it differs from the newest version's. The website pages say that something waits. No database change.

**Tech Stack:** TypeScript, Express, vitest, React, Playwright.

**Spec:** the plan approved on 1 Jan 2027 (its rules are repeated under Global Constraints).

## Global Constraints
- Saved without asking: only the first version of a guideline, and the PDF chosen in `track` / `trackNew`.
- One notice per changed text (`hold` returns `isNew`), none on later checks of the same text.
- A held check has status `unchanged` (the database allows no new status) and says "A changed file waits for your decision.", followed by the archive sentence when it is an archive copy.
- "Use as new version" refuses only the text of the newest version. "Save as earlier version" and uploads refuse any saved text, as today.
- Tests: memory repository and pretend website only.

## Review Focus
- The website goes back to an earlier edition after the newer one was accepted: it must be offered, and must be usable.
- The website goes back to the saved text while the changed file still waits: the entry closes (`settle`), nothing is saved.
- The file changes again between the check and the admin's click: the text of today is saved, once.
- A guideline tracked as a printed page (`mode: 'page'`): its change waits, and is printed again when used.
- An archive copy that waits: the detail still says that it is an archive copy.

### Task 1: The check holds every changed file
**Files:** Modify `backend/src/features/guidelineTracking/tracker.ts` (`judgeChange`, `shelveChange`, `detailOf`, `CHANGED_FILE_WAITS`). Tests: `foundPdfs.test.ts`, `tracker.test.ts`, `trackerBlocked.test.ts`, integration `routes.test.ts`.
**Produces:** `Shelved` gets `waits: boolean`; `withArchiveNote(text: string, seen: Seen): string`, used by `detailOf` and the held note.

- [ ] Change the tests that expect `new_version` from a check, and add the new cases of the test plan. Run: `npx vitest run tests/unit/features/guidelineTracking tests/integration/features/guidelineTracking/routes.test.ts`. Expected: they fail with `new_version` instead of `unchanged`.
- [ ] `judgeChange`: with no versions, `save(...)`; otherwise always `pdfs.hold(...)`, `waits: true`. `shelveChange` settles when `!waits`.
- [ ] Run again: pass. Commit `feat: let a changed file at the tracked address wait for an admin`.

### Task 2: An earlier edition can be used again
**Files:** Modify `tracker.ts` (`assertNotSaved(guidelineId, textHash, among: 'all' | 'newest' = 'all')`, `useFound`). Test: `foundPdfs.test.ts`.

- [ ] Test: accept EDITION, website goes back to SAME, check waits, `useFound(..., 'newest')` gives version 3; with `'oldest'` it rejects with 409; the text of the newest version rejects with 409. Run: first one fails with 409.
- [ ] Implement: `useFound` passes `as === 'newest' ? 'newest' : 'all'`. Run: pass. Commit `fix: let an admin use an edition again that the website went back to`.

### Task 3: The pages say that a PDF waits
**Files:** Modify `frontend/src/features/guidelineTracking/{format.ts,components/WebsiteRow.tsx,components/SourceCard.tsx,pages/WebsitesPage.tsx}`. Tests: `format.test.ts`, `pages/WebsitesPage.test.tsx`, `pages/GuidelineVersionsPage.test.tsx`; e2e `trackingDecisions.spec.ts` with `trackingStub.ts`.

- [ ] Tests, with these exact texts: `checkTone('unchanged').label` is `No new version`; a row with `waitingPdfs: 1`, reviewed and not failed, shows `1 PDF to look at` and not `Up to date`; the summary is `2 websites checked: 1 has PDFs to look at.` / `2 have PDFs to look at.`, and stays `nothing new` when none waits; the set-up text is `It is checked on a schedule. Every new PDF is listed here, and an admin chooses which one is the new version.` Run: fail.
- [ ] Implement. The summary is worked out while drawing, from the checked ids, their statuses and the reloaded overview's `waitingPdfs`, so it is right once the list is fresh. Run: pass. Commit `feat: say on the website pages that a PDF waits`.

### Task 4: Whole flow
- [ ] Review the diff, one fresh reviewer, browser check at 390, 768 and 1280 px on a local practice server, completion report. Full suites once, only before going live. Push only after the user's yes.
