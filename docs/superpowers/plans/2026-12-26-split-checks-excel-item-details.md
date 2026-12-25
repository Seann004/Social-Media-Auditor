# Split joined AI checks, keep Excel item details: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Claude's Full document checklists split joined requirements. Excel imports keep each item's name, ID and answer options. The Audit page shows answer options as a hint.

**Architecture:** Task 1 adds one prompt rule. Task 2 makes the Row Type importer paths in `processExcelData` read three more columns and GROUP rows. Task 3 adds a pure formatter that the Audit page item card uses.

**Tech Stack:** Express + TypeScript (Vitest, fake Claude server), React 18 + Vite (Vitest + Testing Library), xlsx.

**Spec:** C:\Users\den51\.claude\plans\spicy-moseying-biscuit-of-dca88e00-1b06-4143-828c-1435d9a3c95a.md

## Global Constraints

- The prompt names no particular guideline (no EDPB, GDPR, ICO, eSafety, ONSA).
- No dark mode: single light theme (DESIGN.md). Hint text uses `text-2xs text-slate-500`, wraps.
- Existing library items are not changed. No DB migration.
- Tests use fakes only. No real Claude call in tests.

## Review Focus

1. A sheet with an Answer Options header written differently ("answer_options", "ANSWER OPTIONS") must still be read.
2. A blank Answer Options cell gives no answers line, never "Answers: ".
3. A GROUP row must not change the item's category, only its traceability path. A new SUBSECTION or SECTION ends the group.
4. Answer options with spaces around the slashes ("Yes - Prohibited/ Yes - Restricted/ No") must come out trimmed.
5. Item ID cells read as numbers (2.6 as a number) must keep their text form.

---

### Task 1: Prompt rule for joined requirements

**Files:** Modify `backend/src/features/generator/wholeDocument.ts` (`buildWholeDocumentPrompt`). Test: `backend/tests/unit/features/generator/wholeDocument.test.ts`.

- [ ] Add a test asserting that the system prompt contains `'two checks'`, `'such as'` and `'re-read'`, and still names no guideline. Run it and see it fail.
- [ ] Add these lines to the prompt after the "one check that tests one thing" line:
  - "When "and" or "or" joins two things the service must do, write two checks."
  - "Examples after "such as" or "for example" illustrate one check and stay in it."
  - "Before answering, re-read every question and split any that still joins two requirements."
- [ ] Run the generator tests (pass) and `npx tsc --noEmit`.

### Task 2: Excel import keeps name, ID, answer options, group path

**Files:** Modify `frontend/src/features/generator/pages/GeneratorPage.tsx` (`processExcelData`). Test: `frontend/tests/unit/features/generator/pages/GeneratorPage.test.tsx`.

- Header path: `colMap.answerOptions = rowLower.indexOf('answeroptions')`.
- Fallback with fixed columns: `answerOptions: 5`.
- Header found in the third branch: an exact match on `answeroptions`, ignoring spaces.
- Each ITEM row gets:
  - `itemName: name || undefined`;
  - `itemCode: id || undefined`;
  - `answerOptions: options || undefined`.
- GROUP rows: keep `activeGroup` (its name). The trace path is `[section, ...subsections, group, itemName]`. Reset it on SECTION and SUBSECTION.

Tests:
- A sheet with an `Answer Options` column: the preview shows "1.1.1 · Age gate", and saving sends itemCode, itemName and answerOptions.
- A GROUP row appears in the trace path but not in the category.
- A blank answer-options cell is saved as undefined.
- The fixed-column fallback reads answer options from column 6.

- [ ] Red, then green, then the generator tests.

### Task 3: Audit page answers hint

**Files:**
- Create `frontend/src/features/audits/answerOptions.ts`, exporting `formatAnswerOptions(raw?: string): string | null`. It splits on `/`, trims, drops empty parts, and joins with ` · `. Blank input gives null.
- Modify `frontend/src/features/audits/pages/AuditPage.tsx`: below the question `<p>`, add `<p className="mt-1 text-2xs text-slate-500 break-words">Answers: {formatted}</p>` when `formatted` is set.

**Tests:**
- `frontend/tests/unit/features/audits/answerOptions.test.ts`: plain, spaced, blank, undefined, and only-slashes inputs.
- `AuditPage.filter.test.tsx` gets a fixture item with answerOptions. Assert the line shows for it and that items without options have none.

- [ ] Red, then green; frontend tsc and build.
