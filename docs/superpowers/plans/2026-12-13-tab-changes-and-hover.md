# Tab changes and hover-before-giving-up Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (native, this session). Steps use checkbox (`- [ ]`) syntax.

**Goal:** Stop the app check from wasting steps on TikTok tabs and hover-only buttons.

**Architecture:** Two independent changes.
- **Step wording:** a same-address click that replaced most of the page is described by the entries it now shows (appStepNotes.ts).
- **Click:** a click whose point is covered hovers the element once, waits, and checks the point again before failing (appSessionActions.ts, with a new in-page helper in appReadSource.ts reached through appRead.ts).

**Tech Stack:** TypeScript, Playwright, Vitest, the fake social app in tests/fixtures/socialApp.ts.

**Spec:** the approved plan at C:\Users\den51\.claude\plans\jiggly-strolling-popcorn-of-666f866c-0539-44ef-a8ea-3aaa9fce3e98.md

## Global Constraints

- Hovering never clicks, types or changes anything. The safety checks on a click run before clickElement, as today.
- The text for a click that truly changed nothing stays `page unchanged`. Today's menu wording (`page unchanged; a menu or panel opened with: …`) and message wording (`page unchanged, now showing: "…"`) stay the same.
- One hover and one retry per click; the wait is `APP_HOVER_SETTLE_MS = 300` in config.ts.

## Review Focus

- A page that is the same before and after, with only its order changed, must still read `page unchanged`.
- A sign-in form replaced by home at the same address now reads as "now shows …". This is an intended change; the existing test that pinned `page unchanged` is updated.
- An element still covered after the hover must fail with COVERED and click nothing (the existing /covered test).
- A stale ref after a navigation must still fail with "the page changed" and must not hover.
- An element with no box of its own (it shows only on hover) is hovered through its nearest shown container.

---

### Task 1: Describe a same-address page swap

**Files:**
- Modify: `backend/src/features/evidence/appStepNotes.ts` (openedEntriesOf, pageDetail)
- Test: `backend/tests/unit/features/evidence/appStepNotes.test.ts`

**Interfaces:** Produces the new detail text `page unchanged in address; it now shows: "A", "B", … (+N more)`. It is used only as step text.

- [ ] **Step 1:** Write the failing tests in the `pageDetail` describe block.
  - A swapped panel: before has tabs `Account`, `Privacy`, `Family Pairing` plus panel links `Manage account`, `Password`, `Delete account`, `Log out`, `Language`. After has the same three tabs plus `Private account`, `Direct messages`, `Comments`, `Mentions`, `Download your data`, `Blocked accounts`. Expect `page unchanged in address; it now shows: "Private account", "Direct messages", "Comments", "Mentions", "Download your data", "Blocked accounts"`.
  - Update the existing replaced-page test (sign-in form → home) to expect `page unchanged in address; it now shows: "Settings", "Messages", "Profile", "Help centre", "Post"`.
  - Reordered only: the same elements in another order gives `page unchanged`.
  - Fewer than 3 new entries on a swap gives `page unchanged`.
- [ ] **Step 2:** Run `npx vitest run tests/unit/features/evidence/appStepNotes.test.ts`. Expected: the new tests fail.
- [ ] **Step 3:** Have openedEntriesOf return `{ text, words, swapped: boolean }`, where `swapped` is true where it returns null today because most named controls are gone. pageDetail uses the swapped wording when `swapped` is true. The message rule keeps priority as today.
- [ ] **Step 4:** Run the file again, then all evidence unit tests. Expected: all pass.

### Task 2: Hover, then retry a covered click once

**Files:**
- Modify: `backend/src/features/evidence/appReadSource.ts`: add `hoverPoint(ref)` beside `point`, and export it on `__evidenceApp`.
- Modify: `backend/src/features/evidence/appRead.ts`: add `export async function hoverPoint(world, ref): Promise<Point | null>`.
- Modify: `backend/src/features/evidence/appSessionActions.ts`: clickElement.
- Modify: `backend/src/features/evidence/config.ts`: `APP_HOVER_SETTLE_MS = 300`.
- Modify: `backend/tests/fixtures/socialApp.ts`: add a `GET /hover-post` page.
- Test: `backend/tests/unit/features/evidence/appSession.test.ts`.

**Interfaces:**
- `hoverPoint` gives the centre of the element's box, or of its nearest ancestor with a box, scrolled into view. It returns null for a stale ref or when nothing has a box. It never checks what sits on top.

- [ ] **Step 1:** Add the fake page `/hover-post`: a post `<article>` holding a `more` button. A see-through overlay covers the button until the mouse enters the article, and is removed on `mouseenter`. Clicking `more` sets `#status` to `More pressed`.
- [ ] **Step 2:** Write the failing tests:
  - On `/hover-post`, clicking `more` is ok and `#status` becomes `More pressed`.
  - The existing `/covered` test still fails with COVERED, and nothing is followed.
- [ ] **Step 3:** Run `npx vitest run tests/unit/features/evidence/appSession.test.ts -t "hover"`. Expected: the new test fails with COVERED.
- [ ] **Step 4:** Implement it. In clickElement, when elementPoint is null, get `hoverPoint`. If there is one: `page.mouse.move`, wait `APP_HOVER_SETTLE_MS`, then call elementPoint again. Click if it is not null; otherwise fail with COVERED. A stale world still throws PageChangedError, as requireWorld does today.
- [ ] **Step 5:** Run the session tests, then all evidence unit tests. Expected: all pass.

### Task 3: Whole-suite checks and commit

- [ ] Run the backend `npx tsc --noEmit -p .` and `npx vitest run`; run the frontend type check and tests.
- [ ] Code review of the diff.
- [ ] Commit the changed files by path: `feat: app check describes tab swaps and hovers before giving up on a covered click`.
