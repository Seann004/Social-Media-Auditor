# Guideline Excel Export in the Checklist Template — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make "Export to Excel" on the Guidelines page write the same template as the user's ICO / EDPB / eSafety checklists (header rows, styling, Findings dropdowns, Score formulas, compliance summary), keeping Severity as one extra last column.

**Architecture:** `exportRows.ts` lays out cell values and row kinds (pure, no library). `exportWorkbook.ts` turns that layout into an ExcelJS workbook (styles, OptionLists sheet, validations, formulas, merges, freeze). `exportExcel.ts` keeps `exportFileName` and `exportGuidelineToExcel`, which dynamic-imports ExcelJS and the workbook builder, then downloads a Blob.

**Tech Stack:** React 18, TypeScript, Vite, Vitest + Testing Library, ExcelJS 4.4.0 (new), SheetJS `xlsx` (importer only, tests).

**Spec:** C:\Users\den51\.claude\plans\spicy-moseying-biscuit-of-dca88e00-1b06-4143-828c-1435d9a3c95a.md (approved plain-language plan)

## Global Constraints

- Template values below come from the user's eSafety / EDPB files in Drive; copy them exactly.
- Columns (A–L): Row Type, Item ID, Item Name, Item Description, Help Text, Answer Options, Findings, Score, Notes, Clause Reference, `Verbatim Clause Text\n(<guideline name>)`, Severity. No Bil.
- Header: row 1 title `<NAME UPPERCASE>  |  AUDIT CHECKLIST` (A1:I1 merged) + `TRACEABILITY MAPPING` (J1:K1); row 2 labels at A/C/E/G: `Platform / Service Audited:`, `Auditor Name:`, `Audit Date (DD/MM/YYYY):`, `Audit Reference No.:`; row 3 empty input boxes merged A3:B3, C3:D3, E3:F3, G3:I3, and `Source: <fullName>[ | <sourceUrl>]` in J3:K3; row 4 blank; row 5 column titles; row 6 guide row: `''`, `Unique ID.`, `Short label.`, `Audit question.`, `Guidance for auditor.`, `Answer of question`, `AUDITOR FILLS THIS`, `''`, `Optional evidence\n/ observations`, `Exact clause ref.\nfrom source`, `Word-for-word text of that clause. Verify mapping accuracy.`, `critical / major / minor`. Body from row 7. Freeze below row 6.
- Default answer options: `Yes | No | Partially`. OptionLists row N = Nth item's options split on `|`, trimmed.
- Findings validation per item: list `OptionLists!$A$N:$<lastCol>$N`, allowBlank, showErrorMessage, errorStyle stop, errorTitle `Invalid entry`, error `Please select a value from the dropdown list.`, promptTitle `Select finding`, prompt `Choose the applicable answer from the list.`.
- Score formula (row r): `IF(OR(Gr="",Fr="",Fr="N/A"),"",IF(Gr="N/A","N/A",IFERROR(1-(LEN(LEFT(Fr,FIND(Gr,Fr)-1))-LEN(SUBSTITUTE(LEFT(Fr,FIND(Gr,Fr)-1),"|","")))/(LEN(Fr)-LEN(SUBSTITUTE(Fr,"|",""))),"")))`.
- Summary (blank row, then): `COMPLIANCE SUMMARY` (A:K merged), then label in A:G merged + formula in H:K merged, over H<first item row>:H<last item row>: Total Auditable Items `COUNTIF(H,"<>Filled")-COUNTIF(H,"")`; Compliant (Yes = 1 point) `COUNTIF(H,1)`; Partially Compliant (Partially = 0.5) `COUNTIF(H,0.5)`; Non-Compliant (No = 0 points) `COUNTIF(H,0)`; Total Score Achieved `SUMIF(H,"<>"&"Filled",H)`; Maximum Possible Score = total formula; Compliance Rate `IFERROR(SUMIF(...)/MAX(1,COUNTIF(H,"<>Filled")-COUNTIF(H,"")),0)` as percent.
- Styles (Arial; thin border `FFBFBFBF`): title fill 1F3864 white bold 11 centre; TRACEABILITY fill 7B5200 white bold 10; row 2 fill F2F2F2 label bold 8 colour 595959; source fill FFF9E6 italic 8 colour 7B5200; column titles A–I + L fill 2E5FA3, J–K fill 7B5200, white bold 11 centre wrap; guide row fill FFFFFF colour 1F3864 (G FFFDE7, H E2EFDA bold, J FEF3CD, K FFF9E6); SECTION A–I fill 1F3864 white bold, J–K 7B5200 (K italic); SUBSECTION A–I fill 2E5FA3 white bold, J–K 7B5200; GROUP (not in user files — chosen) A–I fill DCE6F2 bold colour 1F3864, J–K FEF3CD; ITEM A/B colour 595959 centre, C–F,I,L black left wrap on white, G fill FFFDE7, H fill E2EFDA bold 1F3864 centre, J fill FEF3CD bold 7B5200 centre, K fill FFF9E6 italic 4A3000; summary title fill 1E7145 white bold 10; summary label fill E2EFDA 9; summary value white bold 9 colour 1F3864.
- Widths A–L: 11, 10, 26, 40, 34, 18, 22, 9, 20, 32, 60, 10. Heights: 1→31.5, 2→32.25, 3→27, 4→6, 5→37.5, 6→27.75.
- ExcelJS is imported dynamically only from `exportGuidelineToExcel`.

## Review Focus

1. A guideline with 0 items: header + summary still valid (formulas over an empty range must not break — use row 7..7 range).
2. Answer options with an "N/A" option or extra spaces: OptionLists trims each.
3. A guideline name containing characters ExcelJS rejects in sheet titles — sheet names are fixed ("Audit Checklist", "OptionLists"), only cell text uses the name.
4. Importer with the new layout: header at row 5, guide row 6 (blank Row Type), summary rows, Severity in L.
5. Export button pressed twice quickly: second press ignored while exporting.

---

### Task 1: exportRows (layout)

**Files:** Create `frontend/src/features/guidelines/exportRows.ts`; Modify `frontend/src/features/guidelines/exportExcel.ts`; Test `frontend/tests/unit/features/guidelines/exportRows.test.ts` (replaces the row tests in `exportExcel.test.ts`).

**Interfaces — Produces:**
- `type RowKind = 'title'|'audit'|'auditInput'|'spacer'|'columns'|'guide'|'SECTION'|'SUBSECTION'|'GROUP'|'ITEM'|'blank'|'summaryTitle'|'summary'`
- `interface SheetLayout { rows: { kind: RowKind; cells: string[] }[]; itemRows: number[]; options: string[][]; firstBodyRow: number; summaryKeys: SummaryKey[] }` (row numbers 1-based)
- `type SummaryKey = 'total'|'compliant'|'partial'|'non'|'score'|'max'|'rate'`
- `buildSheetLayout(guideline, items): SheetLayout`, `answerOptions(item): string`, `splitOptions(text): string[]`, `EXPORT_COLUMNS` (12).

- [ ] Tests (red): header rows 1–6 exact; no Bil; body from row 7 with the same SECTION/SUBSECTION/GROUP/ITEM logic as today (all existing scenarios moved over); section rows repeat id in J and name in K; default options; `itemRows` and `options` aligned; summary rows after one blank row with the 7 labels; empty guideline gives header + summary; source with URL.
- [ ] Implement by moving readTrace/buildTree/allItems/idFromCodes/itemRow/levelRow/writeLevel from exportExcel.ts (drop Bil, add J/K on level rows, add Severity).
- [ ] Run `npx vitest run tests/unit/features/guidelines/exportRows.test.ts` → PASS.

### Task 2: exportWorkbook (styling, dropdowns, formulas)

**Files:** `npm i exceljs@4.4.0`; Create `frontend/src/features/guidelines/exportWorkbook.ts`; Test `frontend/tests/unit/features/guidelines/exportWorkbook.test.ts`.

**Interfaces — Produces:** `buildWorkbook(ExcelJS: typeof import('exceljs'), layout: SheetLayout): import('exceljs').Workbook`; `scoreFormula(row: number): string`; `summaryFormula(key: SummaryKey, first: number, last: number): string`.

- [ ] Tests (red): write to buffer, reload with ExcelJS: sheets `Audit Checklist` + `OptionLists`; A1 fill/font, merges A1:I1, J1:K1, row-3 merges, summary merges; widths; frozen ySplit 6; G per item has list validation to its OptionLists row with the prompt/error texts; H formula equals scoreFormula; OptionLists row N values; summary formulas reference the item range; section/subsection/item fills; Severity cells in L.
- [ ] Implement with a style table keyed by RowKind and column.
- [ ] Run the test file → PASS.

### Task 3: exportGuidelineToExcel + Guidelines page button

**Files:** Modify `exportExcel.ts`, `pages/GuidelinesPage.tsx`; Tests `exportExcel.test.ts`, `pages/GuidelinesPage.export.test.tsx`.

- [ ] Tests (red): `exportGuidelineToExcel` resolves after saving a Blob with the file name (stub `URL.createObjectURL` and anchor click); rejects when the build throws. Page: button disabled with title "Exporting…" while pending, second press ignored; on rejection shows "Couldn't export this guideline to Excel. Try again." and re-enables.
- [ ] Implement: `async exportGuidelineToExcel` → `await import('exceljs')`, `buildSheetLayout`, `buildWorkbook`, `writeBuffer`, download helper. Page: `exportingId` + `exportError` state.
- [ ] Run both test files → PASS.

### Task 4: Round trip through the importer

**Files:** Test `frontend/tests/unit/features/generator/pages/GeneratorPage.test.tsx` (round-trip test).

- [ ] Update the round-trip test to build the real workbook (ExcelJS) → buffer → File → Generator import → Save, comparing question, category, help text, quote, options, code, name, severity. Change processExcelData only if it fails, and report it.
- [ ] Run → PASS. Then `npx vitest run tests/unit/features/generator tests/unit/features/guidelines tests/unit/features/audits tests/unit/lib`, `npx tsc --noEmit -p .`, `npm run build` (check exceljs is a separate chunk).
- [ ] Commit only the touched files after the browser check.
