# Guideline Excel export + Claude-first PDF generator: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Export any guideline as an .xlsx file in the importer's Row Type template, with a Severity column the importer reads back. Make the PDF tab always try Claude, falling back to Groq automatically only when Claude can't be reached.

**Architecture:** The export is frontend only, built from the store data: a pure row builder plus a thin `xlsx.writeFile` wrapper, and an icon on the Guidelines page. The PDF flow drops `EngineChoice`. The job hook exposes a failure reason, and the page runs the existing `processPdfChunks` when that reason is credit, rate or failed, or when no Claude key is set. `request()` attaches the HTTP status to its error, so the hook can tell "unreachable" (no status, 5xx, 404) from "rejected" (400, 413).

**Tech Stack:** React 18, TypeScript, Vitest + Testing Library, xlsx 0.18.

**Spec:** C:\Users\den51\.claude\plans\spicy-moseying-biscuit-of-dca88e00-1b06-4143-828c-1435d9a3c95a.md

## Global Constraints

- Columns, in this exact order: `Bil, Row Type, Item ID, Item Name, Item Description, Help Text, Answer Options, Findings, Score, Notes (optional), Clause Reference, Verbatim Clause Text, Severity`.
- No server change. Every existing Excel file imports exactly as before.
- Fallback reasons: `credit`, `rate`, `failed`, unreachable errors and no key. No fallback for `declined`, `cut_short`, `unreadable` or rejected requests.

## Review Focus

1. Imported items whose quote line 1 is a trace path: strip it on export, or the re-import doubles it. 8 ICO items have no trace prefix and must stay unchanged.
2. Categories nested deeper than "Section > Sub": rebuild the SUBSECTION ids so the importer's prefix stack (`subId.startsWith(parent + '.')`) keeps the nesting.
3. Items of one category that aren't next to each other: group them by category in first-seen order, so each SECTION and SUBSECTION row appears once.
4. A guideline with 0 items: the title row and header only.
5. A Claude job that fails after the page was left: the fallback must use `pendingFull` text that still exists. Otherwise show the error.

---

### Task 1: Export row builder

**Files:** Create `frontend/src/features/guidelines/exportExcel.ts`; Test `frontend/tests/unit/features/guidelines/exportExcel.test.ts`

**Produces:**
- `EXPORT_COLUMNS: readonly string[]`
- `buildExportRows(guideline: Guideline, items: ChecklistItem[]): string[][]`. Row 0 is `[guideline.name]`, row 1 is `EXPORT_COLUMNS`, then the data rows.
- `exportFileName(guideline: Guideline): string`
- `exportGuidelineToExcel(guideline: Guideline, items: ChecklistItem[]): void`

**Algorithm:**
- Group the items by `category` in first-seen order.
- **Category path:** `category.split(' > ')`. Part 0 is the section and the rest are subsections.
- **Trace path:** when `verbatimClauseText`'s first line contains ` -> `, it's a trace path.
  - Its parts are `[rawSection, ...subs(len = path.length - 1), group?, last]`.
  - The section name for the SECTION row is `rawSection`; otherwise use category part 0.
  - The group is the part between the subsections and `last`, when there is one.
  - The item name is `itemName`, or else `last` when `last !== text`.
  - The quote is the rest of the lines after line 1, trimmed.
- **IDs:**
  - The section id is the first number of the section's first item that has an `itemCode`; otherwise a running counter.
  - The subsection id at depth d is the first d+1 numbers of that item code; otherwise `${parentId}.${n}`.
  - The item id is `itemCode`, otherwise empty.
- **Rows:**
  - A SECTION row is `[bil, 'SECTION', id, name, '', …]`.
  - A SUBSECTION row is `[bil, 'SUBSECTION', id, name]`.
  - A GROUP row is `[bil, 'GROUP', '', group]`, emitted when the group changes within a subsection.
  - An ITEM row is `[bil, 'ITEM', code, name, text, helpText, answerOptions, '', '', '', reference, quote, severity]`.
  - Bil counts the data rows from 1.
- **File name:** `${shortName || name} v${version}` with `[\\/:*?"<>|]` replaced by `-`, then `.xlsx`. The version keeps only the part before " (".
- **Writing:** `exportGuidelineToExcel` builds `XLSX.utils.aoa_to_sheet(rows)`, sets the `!cols` widths, `book_append_sheet(wb, ws, 'Checklist')` and `XLSX.writeFile(wb, fileName)`.

- [ ] Step 1: write the tests (imported-style trace, Claude-style codes, no codes, deep nesting, scattered category, empty guideline, file name), then run `npx vitest run tests/unit/features/guidelines/exportExcel.test.ts`. They fail with "module not found".
- [ ] Step 2: implement, then run the same command. It passes.

### Task 2: Importer reads Severity

**Files:** Modify `frontend/src/features/generator/pages/GeneratorPage.tsx` (`colMap` plus both Row Type branches); Test in `GeneratorPage.test.tsx` (the "Excel import keeps item details" describe).

- `colMap.severity` is found by `rowLower.indexOf('severity')`, and in the third branch by the same normalised `findIndex`.
- In each ITEM branch: when `/^(critical|major|minor)$/i` matches the cell, the severity is the lower-cased value; otherwise the existing guess applies.
- Tests: a valid value is used against the wording; an invalid or blank value falls back to the guess; a sheet without the column is unchanged. Also a **round trip**: `buildExportRows`, then `XLSX.utils.aoa_to_sheet`, then the upload helper, then save, must give equal text, category, help, quote, options, code, name and severity.

### Task 3: Export icon on the Guidelines page

**Files:** Modify `frontend/src/features/guidelines/pages/GuidelinesPage.tsx`; Test `frontend/tests/unit/features/guidelines/pages/GuidelinesPage.export.test.tsx`.

- A button with `aria-label={\`Export ${guideline.name} to Excel\`}` and `title="Export to Excel"`. Its icon is `DownloadSimpleIcon` from `@phosphor-icons/react`. Its classes match the delete icon with `hover:text-blue-600 hover:bg-blue-50`. It sits before `VersionsLink` and isn't gated by `isAdmin`.
- `onClick={() => exportGuidelineToExcel(guideline, items)}`, where `items` is the list the row already holds.
- Tests (with the export module mocked): a non-admin sees one button per guideline; a click calls the export with that guideline and only its items.

### Task 4: Failure reason through `request` and the job hook

**Files:** Modify `frontend/src/lib/db.ts` (`request`) and `frontend/src/features/generator/useWholeDocumentJob.ts`; Tests `useWholeDocumentJob.test.tsx` and the db request test if there is one.

- `request` throws `Object.assign(new Error(message), { status: res.status })`. The message is unchanged.
- The hook's failed state becomes `{ kind: 'failed'; message: string; reason: FailureReason | 'rejected' }`. A job failure takes `view.reason`. A thrown error with `status` 400 or 413 gives `'rejected'`; any other thrown error gives `'failed'`.
- `export const FALLBACK_REASONS: ReadonlySet<string> = new Set(['credit', 'rate', 'failed'])`.

### Task 5: Claude-first PDF flow with automatic Groq fallback

**Files:** Modify `GeneratorPage.tsx` and `components/WholeDocumentStart.tsx`; Delete `components/EngineChoice.tsx` and `tests/.../EngineChoice.test.tsx`; Update the PDF-import and Full document describes in `GeneratorPage.test.tsx`.

- Remove the `engine` state and `<EngineChoice>`. `handlePdfParse` always sets `pendingFull`.
- `const claudeReady = wholeInfo?.available === true`. `WholeDocumentStart` gains `mode: 'claude' | 'quick'`:
  - in quick mode the button reads "Start (Quick draft)", there's no cost line, and the text reads "No Claude key is set on the server, so the free Quick draft (Groq) will be used: it reads about 100,000 characters and gives up to 12 items.";
  - pressing it runs `runQuickDraft(note)`.
- `runQuickDraft(note: string)`:
  - `setAiErrors((p) => [...p, note])` and `setGenerating(true)`;
  - chunks `chunkText(removeTOC(pendingFull.text))`, then `setPdfStep(2)` and the chunk counters;
  - `processPdfChunks(chunks, pendingFull.fileName)`, `wholeJob.reset()` and `setPendingFull(null)`.
- An effect on `wholeJob.state`: when it's failed with a reason in `FALLBACK_REASONS` and `pendingFull` is set, call `runQuickDraft(\`Claude couldn't be reached (${REASON_LABEL[reason]}), so the free Quick draft (Groq) was used. It reads about 100,000 characters and gives up to 12 items.\`)`. The labels are credit → "credit used up", rate → "too many requests", failed → "no answer".
- The PDF description text becomes: "Select a social media child safety guideline PDF. Claude reads the whole document and writes the checklist; if Claude can't be reached, the free Groq Quick draft is used instead."

Tests:
- no radio buttons;
- upload shows Start with an estimate;
- Start calls Claude;
- for each of credit, rate and failed, plus a thrown network error: `processTextChunk` is called, the note appears and the result comes from Groq;
- for each of declined, cut_short, unreadable and rejected: the error shows and `processTextChunk` isn't called;
- `available: false` and an info failure both give "Start (Quick draft)", which runs Groq with the no-key note.
- Update the existing PDF import tests to go through the no-key Start (their `getWholeDocumentInfo` mock gives `available: false`).

### Task 6: Verify

- Targeted runs: `npx vitest run tests/unit/features/generator tests/unit/features/guidelines tests/unit/features/audits`, `npx tsc --noEmit`, `npm run build`.
- Browser check on a separate copy of the site (backend `CLAUDE_BASE_URL`, or the equivalent pointed at a closed port, for the fallback). Follow the spec's verification list.
- Commit only these files.
