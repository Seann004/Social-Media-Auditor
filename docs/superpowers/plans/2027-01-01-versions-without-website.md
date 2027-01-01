# Versions Without A Website Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An admin can skip the website and still use versions, Compare and the checklist for a guideline.

**Architecture:** The server gets one new way to make a guideline: from an uploaded PDF, read before anything is saved and undone when saving fails. The website reuses the upload form for it, offers a skip in the tracking dialog, and lists guidelines that have versions but no website.

**Tech Stack:** TypeScript, Express 4, zod, React 18, Tailwind 3, vitest, Playwright.

**Spec:** the plain-language plan approved by the user on 1 January 2027 (its content is repeated in the tasks below).

## Global Constraints

- No database change and no AI call.
- Admins only. Same limit (`MAX_DOCUMENT_BYTES`) and checks as `POST /guidelines/:guidelineId/versions`.
- Skip text: `No website to check? Skip, and upload the PDF`. Not shown when a website is tracked already.
- Filter: `No website`. Row label: `Not checked automatically`. Row button: `Upload new version`.
- `All`, `Needs a look` and `Check all websites` cover tracked websites only.
- Existing components and classes only; 390, 768 and 1280 px. The website has no dark mode.

## Review Focus

- A file that is no PDF, or a PDF without text: no guideline is left behind.
- A name that is taken already: refused, also when another admin made it meanwhile.
- Saving the version fails after the guideline was made: the guideline is removed again.
- A double click on "Create guideline": one guideline.
- A guideline with neither a version nor a website: not in the "No website" list.

### Task 1: Server

**Files:**
- Modify: `backend/src/features/guidelineTracking/tracker.ts`, `backend/src/features/guidelineTracking/routes.ts`, `backend/src/server.ts`
- Test: `backend/tests/unit/features/guidelineTracking/trackerNew.test.ts`, `backend/tests/integration/features/guidelineTracking/routes.test.ts`

**Interfaces:**
- Produces: `Tracker.createFromUpload(name: string, request: Pick<UploadRequest, 'bytes' | 'fileName' | 'label'>, userId: string): Promise<{ guidelineId: string; version: GuidelineVersion }>`; `GuidelineLibrary.create({ name, url: string | null, userId })`; `POST /guideline-tracking/guidelines/from-pdf?name&fileName&label` with a PDF body, answering 201 `{ guidelineId, version, state }`.

- [ ] Write the failing tests: version 1 with origin `upload`, no source, library called with `url: null`; unreadable PDF, taken name and failed saving leave nothing behind; the route refuses a head auditor, an empty body and a missing name.
- [ ] Run them: they fail because the function and route do not exist.
- [ ] Implement. `assertNameFree(name)` and `saveUpload(guidelineId, document, request, userId)` are shared with `trackNew` and `upload`. `server.ts` writes `1.0 (PDF)` and source `''` without a URL.
- [ ] Run the tracking tests. Commit.

### Task 2: Skip in the dialogs

**Files:**
- Modify: `frontend/src/features/guidelineTracking/api.ts`, `components/TrackDialog.tsx`, `components/RejectedWebsite.tsx`, `components/UploadVersionDialog.tsx`, `components/AddWebsiteDialog.tsx`, `pages/WebsitesPage.tsx`
- Test: `frontend/tests/unit/features/guidelineTracking/components/RejectedWebsite.test.tsx`, `pages/WebsitesPage.test.tsx`

**Interfaces:**
- Consumes: the route of Task 1.
- Produces: `createGuidelineFromPdf(name: string, request: UploadRequest)`; `type UploadWay = string | (() => void)`, the prop `upload` of `TrackDialog` and `RejectedWebsite` in place of `uploadTo`; optional `title`, `subtitle`, `action` on `UploadVersionDialog`.

- [ ] Write the failing tests: the skip is there before any address is opened; absent on a change; a link for a library guideline; the form for an own one, which creates it and opens its Versions page; a server error stays in the form with the file kept.
- [ ] Run them, implement, run again. Commit.

### Task 3: The list

**Files:**
- Modify: `frontend/src/features/guidelineTracking/pages/WebsitesPage.tsx`, `components/WebsiteRow.tsx`
- Test: `pages/WebsitesPage.test.tsx`

- [ ] Write the failing tests: filter, number, row label, upload link for admins only, no "Check now", "Check all websites" leaves them out, guidelines without versions are left out.
- [ ] Run them, implement, run again. Commit.

### Task 4: Whole flow

- [ ] `frontend/tests/e2e/addWebsite.spec.ts` with `trackingStub.ts`: skip for both kinds, at 390, 768 and 1280 px.
- [ ] Code review, completion report. Full suites once before going live. Push only after the user's yes.
