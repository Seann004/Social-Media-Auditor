# Extraction: age groups, evidence source and answer options — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Claude's Full document extraction covers every age group a guideline names, tags each item "product" or "documents", and gives answer options (with N/A for conditional questions); the tag is stored, shown and exported.

**Architecture:** Three prompt rules and two new reply fields in `wholeDocument.ts`; one new nullable column `evidenceSource` on `Checklist_Item` threaded through the backend item reads/writes and the frontend item types; small display additions on three pages; export keeps N/A out of the written options.

**Tech Stack:** Express/TypeScript, zod, Supabase; React 18 + Vite; ExcelJS; Vitest.

**Spec:** C:\Users\den51\.claude\plans\spicy-moseying-biscuit-of-dca88e00-1b06-4143-828c-1435d9a3c95a.md (approved plain-language plan)

## Global Constraints

- Prompt rules name no guideline (existing test asserts this).
- Allowed evidence values: exactly `product`, `documents`; anything else is stored as null.
- Default answer options: `Yes | Partially | No`; conditional ("If …") questions: `Yes | Partially | No | N/A`.
- The migration must run before any backend code that selects `evidenceSource` runs (every item select names its columns).
- Single light theme; reuse each page's existing grey chip classes; wrap at phone width.

## Review Focus

1. Claude returns `evidenceSource` in another case or wording ("Documents", "product itself") → normalised by first word, case-insensitive; unknown → null, item kept.
2. Claude returns answer options as an array, or with "/" → joined/normalised into the "|" form.
3. A question starting "If" but options without N/A → N/A appended.
4. Export of an Excel-imported item whose options are only "N/A" (EDPB file has these) → written cell stays "N/A" (unchanged), dropdown "N/A".
5. Saving a guideline whose item carries `evidenceSource: "anything"` → server rejects with 400 naming the item.

---

### Task 1: Prompt and reply shape (backend)

**Files:** Modify `backend/src/features/generator/wholeDocument.ts`; Test `backend/tests/unit/features/generator/wholeDocument.test.ts`

**Produces:** `GeneratedItem.evidenceSource: 'product' | 'documents' | null`, `GeneratedItem.answerOptions: string`; exported `defaultAnswerOptions(text: string): string`, `normaliseAnswerOptions(raw: unknown, text: string): string`, `normaliseEvidence(raw: unknown): 'product' | 'documents' | null`.

- [ ] Tests (red): prompt contains "age group", "evidenceSource", "answerOptions", "N/A"; still names no guideline; parse keeps `evidenceSource` "documents", maps "Product" → product, "elsewhere" → null with the item kept; options array `["Yes","No"]` → "Yes | No"; "Yes/No/Partially" → "Yes | No | Partially"; missing options on "If the service …?" → "Yes | Partially | No | N/A"; missing on a plain question → "Yes | Partially | No"; given options for an "If" question without N/A → N/A appended.
- [ ] Implement: three prompt lines + two fields in the JSON shape; `ItemSchema` gains `evidenceSource: z.unknown()`, `answerOptions: z.unknown()`; `shapeItem` uses the helpers.
- [ ] Run `npx vitest run tests/unit/features/generator` — green; `npx tsc --noEmit`.

### Task 2: Storage (backend)

**Files:** Create `backend/supabase/migrations/015_item_evidence_source.sql`; Modify `backend/src/services/dbService.ts`, `backend/src/server.ts`; Test the existing dbService/server unit tests that cover `createGuideline` and `POST /api/guidelines` (find with grep `createGuideline`).

- [ ] Migration: `alter table "Checklist_Item" add column if not exists "evidenceSource" text;` plus a check constraint (`drop constraint if exists` then add) allowing null, 'product', 'documents'. Comment header like 014.
- [ ] Tests (red): `findGuidelineItemProblem` rejects `evidenceSource: "x"` ("Item 1 … evidenceSource …"), accepts null/absent/'product'/'documents'; `createGuideline` writes `evidenceSource` (null when absent); library item mapping returns it.
- [ ] Implement: add `evidenceSource` to `DbChecklistItem`, `LIBRARY_ITEM_COLUMNS`, `mapLibraryItem`, the three audit-copy selects/maps (lines ~996, ~1044, ~1305), and `createGuideline` input + insert. Manual add-item route unchanged (manual items have no source).
- [ ] Run targeted backend tests; `npx tsc --noEmit`.

### Task 3: Frontend types, save and display

**Files:** Create `frontend/src/features/guidelines/evidenceSource.ts`; Modify `frontend/src/types/index.ts`, `frontend/src/lib/db.ts`, `frontend/src/store/useStore.ts` (mapDbItem, createGuideline payload), `frontend/src/hooks/useProjectData.ts`, `frontend/src/features/generator/wholeDocumentApi.ts`, `frontend/src/features/generator/pages/GeneratorPage.tsx`, `frontend/src/features/guidelines/pages/GuidelinesPage.tsx`, `frontend/src/features/audits/answerOptions.ts`, `frontend/src/features/audits/pages/AuditPage.tsx`; Tests beside the existing ones.

**Produces:** `evidenceLabel(source?: string | null): string | null` → "On the product" / "Needs company documents" / null.

- [ ] Tests (red): `evidenceLabel`; `formatAnswerOptions("Yes | Partially | No")` → "Yes · Partially · No" (and "/" still works); Generator: a Claude result item with `evidenceSource: 'documents'` and options shows "Needs company documents" and "Answers: Yes · Partially · No | …" in the preview, and Save sends `evidenceSource` and `answerOptions`; Guidelines page expanded item shows the chip; Audit page answers line adds "· Needs company documents".
- [ ] Implement; run the touched test files; `npx tsc --noEmit -p .`.

### Task 4: Export with N/A and evidence note

**Files:** Modify `frontend/src/features/guidelines/exportRows.ts`; Test `frontend/tests/unit/features/guidelines/exportRows.test.ts`, `exportWorkbook.test.ts`.

- [ ] Tests (red): item with "Yes | Partially | No | N/A" → Answer Options cell "Yes | Partially | No", layout options `['Yes','Partially','No','N/A']`; options only "N/A" → cell "N/A", options `['N/A']`; Notes cell "Evidence: needs company documents" / "Evidence: on the product" / empty when null; workbook dropdown for that row spans 4 columns (`$A$n:$D$n`).
- [ ] Implement in `answerOptions` / item row writer (dropdown range already follows the option count; check `exportWorkbook.ts` uses the row's length, adjust only if it hard-codes 3).
- [ ] Run guidelines tests; build.

### Task 5: Verify

- [ ] Ask the user to run migration 015 in the Supabase SQL editor; confirm the column exists with a read-only select.
- [ ] Browser check on 3200/5280 with the fake Claude server (coordinate Chrome first); save, library, audit, export; delete test data.
- [ ] One paid ICO run (~$0.60), saved; measure the plan's targets.
- [ ] Code review, completion report, commit (ask before push).
