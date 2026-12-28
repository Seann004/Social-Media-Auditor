# Extraction definitions and quality report Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Full document extraction's patch rules with one written definition of a check, let code set severity, categories and item numbers, record the model that answered, show a free quality report before saving, and send Claude cleaned PDF text.

**Architecture:** Claude reports plain facts per check (section heading, list or single, requirement or recommendation, direct harm). Small backend modules turn the facts into severity (`severity.ts`), group and number the checks (`numbering.ts`) and measure the result (`quality.ts`); `extractWholeDocument` wires them and returns `answeredBy` and `quality`. The frontend cleans the PDF text before sending (`pdfText.ts`) and shows the report as a panel with item chips (`QualityReport.tsx`, `qualityFlags.ts`).

**Tech Stack:** TypeScript, Express backend, Anthropic SDK (streamed beta messages, server-side fallbacks), zod, Vitest; React 18 + Vite + Tailwind frontend, pdfjs-dist 6, Testing Library.

**Spec:** `C:\Users\den51\.claude\plans\spicy-moseying-biscuit-of-dca88e00-1b06-4143-828c-1435d9a3c95a.md` (approved plain-language plan).

## Global Constraints

- The prompt names no guideline: never "EDPB", "GDPR", "ICO", "eSafety", "ONSA".
- Severity: requirement + direct harm = critical; requirement, no harm = major; recommendation + harm = major; recommendation, no harm = minor. A missing fact counts as "requirement" / "no direct harm" (so missing facts give major).
- Item numbers have two parts: section number, then position in the section (`4.1`, `4.2`).
- A category is one section heading (first spelling, at most 120 characters); a blank heading is "General".
- Tests use the fake Claude server (`backend/tests/helpers/fakeClaudeStream.ts`) and made-up items only: no real API call, no database write.
- The Generator page has a single light theme (DESIGN.md); the panel wraps to one column below the `sm` breakpoint.
- New objects only (no mutation); functions under 50 lines; files under 400 lines.

**Changed from the approved plan, from the real PDFs (2026-12-27):** a line counts as page furniture only when it sits in the first or last 3 lines of at least 30% of pages (at least 3), with digits masked. The "3 or more pages" rule would have dropped real ICO headings and repeated age-table text, so repeated table headings stay. A line-end hyphen is kept when the word is rejoined: all 28 such cases in the two PDFs are compounds ("risk-based", "sign-up"). Text runs on one line are joined with a space, which keeps every EDPB quote today's text finds (54 of 56); joining without a space lost 3.

## Review Focus

1. Claude writes a fact in another form (`"Requirement"`, `"recommendation."`, `"yes"`, `"true"`, `1`): the code still reads it, and anything unreadable falls back to the default. Pinned in Task 1.
2. Two different sections share generic text under different numbers ("3. Overview", "4. Overview"): they are never merged. Pinned in Task 2.
3. Sections numbered with dots ("3.1 …") or partly unnumbered: they are numbered 1…N in order and codes never clash. Pinned in Task 2.
4. Old-style text with bullets inline on one line (today's saved texts): split-list detection still finds the list. Pinned in Task 3.
5. A PDF with a bare page number at the foot of every page and a footnote number at the foot of a few: the page numbers go, the footnote text stays. Pinned in Task 5.

---

### Task 1: Severity from two facts

**Files:**
- Create: `backend/src/features/generator/severity.ts`
- Test: `backend/tests/unit/features/generator/severity.test.ts`

**Interfaces:**
- Produces: `type Level = 'requirement' | 'recommendation'`; `readLevel(raw: unknown): Level | null`; `readHarm(raw: unknown): boolean | null`; `severityFor(level: Level | null, directHarm: boolean | null): Severity`. `Severity` moves here from `wholeDocument.ts`, which re-exports it.

- [ ] **Step 1: Write the failing tests**
  - `severityFor` table: `('requirement', true)` → `'critical'`, `('requirement', false)` → `'major'`, `('recommendation', true)` → `'major'`, `('recommendation', false)` → `'minor'`.
  - Missing facts: `(null, null)` → `'major'`; `(null, true)` → `'critical'`; `('recommendation', null)` → `'minor'`.
  - `readLevel`: `'requirement'`, `'Requirement'`, `' requirement.'` → `'requirement'`; `'Recommendation'` → `'recommendation'`; `'good practice'`, `''`, `42`, `undefined` → `null`.
  - `readHarm`: `true` → `true`; `false` → `false`; `'yes'`, `'True'`, `'YES.'` → `true`; `'no'`, `'false'` → `false`; `'maybe'`, `1`, `null` → `null`.

- [ ] **Step 2: Run to see them fail.** `cd backend && npx vitest run tests/unit/features/generator/severity.test.ts`. Expected: FAIL, module not found.

- [ ] **Step 3: Implement** the three functions. Read the first word of a string, lower-cased, as `normaliseEvidence` does in `wholeDocument.ts`.

- [ ] **Step 4: Run them.** Same command. Expected: PASS.

### Task 2: Group checks into sections and number them

**Files:**
- Create: `backend/src/features/generator/numbering.ts`
- Test: `backend/tests/unit/features/generator/numbering.test.ts`

**Interfaces:**
- Produces: `sectionKey(heading: string): string`; `printedNumber(heading: string): string | null`; `numberSections<T extends { section: string }>(items: readonly T[]): (Omit<T, 'section'> & { category: string; itemCode: string })[]`. The output is grouped (sections in order of first appearance, items in reply order within each section).

Values the tests pin:
- Prefix words recognised before a number: `standard`, `section`, `chapter`, `part`, `article`, `principle`, `use case` (any case).
- `printedNumber` takes a whole number of 1–3 digits at the start (after an optional prefix word) that is not followed by `.digit`. Leading zeros are dropped.
- `sectionKey`: NFKC, lower case, `&` read as `and`, the leading prefix and number (dotted or not, with following `.` `:` `)` `-` `–` `—`) removed, then everything but letters and digits removed. If nothing is left, the key is the whole heading's letters and digits.
- Two headings merge only when their keys are equal and their printed numbers are equal or at least one has none.
- Printed numbers are used when every section has one and they are all different; otherwise sections are numbered 1…N in order.
- A blank heading is "General"; a heading is cut to 120 characters.

- [ ] **Step 1: Write the failing tests**
  - Groups by heading in first-appearance order: sections `A, B, A` → categories `[A, A, B]` in that order, codes `1.1, 1.2, 2.1`.
  - Merges spelling variants and keeps the first spelling: `'4. Detrimental use of data'`, `'Standard 4: Detrimental Use of Data'`, `'Detrimental use of data'` → one category `'4. Detrimental use of data'`.
  - Merges `'Parental controls & monitoring'` with `'Parental controls and monitoring'`.
  - Never merges `'3. Overview'` with `'4. Overview'` (two categories).
  - Uses printed numbers when all are present and different: `'2. Data'`, `'5. Toys'` → codes `2.1`, `5.1`.
  - Numbers in order when one section has no number: `'2. Data'`, `'Annex C: Lawful basis'` → codes `1.1`, `2.1`.
  - Numbers in order when two printed numbers are the same: `'1. Scope'`, `'1. Best interests'` → `1.1`, `2.1`.
  - Does not take a dotted number: `'3.1 Opening an account'`, `'3.2 Staying informed'` → `1.1`, `2.1`.
  - A blank or whitespace heading becomes `'General'`; a 300-character heading becomes 120 characters.
  - `printedNumber('Use case 07: Sign-up')` → `'7'`; `printedNumber('2019 review')` → `null`.
  - The input list is not changed (deep-equal to a copy taken before).

- [ ] **Step 2: Run to see them fail.** `npx vitest run tests/unit/features/generator/numbering.test.ts`. Expected: FAIL, module not found.

- [ ] **Step 3: Implement.** Build groups in one pass (each group keeps first heading, key and number), then choose printed or sequential numbers and emit new items with `category` and `itemCode`, leaving out `section`.

- [ ] **Step 4: Run them.** Expected: PASS.

### Task 3: The quality report

**Files:**
- Create: `backend/src/features/generator/quality.ts`
- Test: `backend/tests/unit/features/generator/quality.test.ts`

**Interfaces:**
- Consumes: `normaliseForMatch` from `../evidence/quotes.js`; `Severity` from Task 1.
- Produces:
  ```ts
  export interface QualityReport {
    quotes: { found: number; total: number }
    severalThings: string[]                       // ids of single checks that may ask several things
    repeats: { first: string; second: string }[]  // id pairs
    splitLists: string[][]                         // ids of 3+ checks that each quote one bullet of one list
    categories: { total: number; oneItem: string[] }
    severity: Record<Severity, number>
  }
  export interface QualityItem { id: string; text: string; category: string; severity: Severity; checkKind: 'list' | 'single'; verbatimClauseText: string; quoteFound: boolean }
  export function mayAskSeveralThings(question: string): boolean
  export function buildQualityReport(items: readonly QualityItem[], documentText: string): QualityReport
  ```

Algorithms (the values tests pin):
- **Several things** (the measure used for the baselines, `scratchpad/pa/fair.mjs`): drop a leading `^(if|where|when|for)\b[^,:?]*[,:]\s*`, bracketed text and example lists (`such as`, `for example`, `for instance`, `including`, `e.g.`, `like` up to the next `, and/or is|are|does|do|has|have|can`, `?` or the end). Then count `,`, ` and `, ` or `. Three or more means flagged. Only `checkKind: 'single'` items are flagged.
- **Repeats:** lower-case words of the question; age ranges removed (`\d{1,2}\s*(-|–|to)\s*\d{1,2}`, and the words `aged`, `age`, `ages`, `years`, `year`, `olds`, `old`); common words removed (a fixed list of about 60 such as `the a an of to and or in on for is are does do with that this by be it its their they any all as at from has have if not`). A pair is flagged when both keep at least 3 words and the overlap of their word sets is 0.8 or more (shared ÷ all distinct).
- **Split lists:** in `normaliseForMatch(documentText)`, bullet glyphs `[\u2022\u25E6\u25AA\u25CF\u2023\u2043\uF0B7\uF0A7]` mark bullets. Bullets less than 600 characters apart belong to one list. Each bullet runs to the next bullet, and the last one in a list runs 600 characters. An item belongs to a bullet when its quote (the part before the first `...` if cut) is found and lies wholly inside that bullet. A list with 3 or more items is reported, its ids in item order.
- **Categories:** distinct categories, and those with exactly one item, in first-seen order.

- [ ] **Step 1: Write the failing tests**
  - Quotes: 3 items with `quoteFound` true, false, true → `{ found: 2, total: 3 }`.
  - Several things: `'Does the service offer A, B, C and D?'` flagged; the same as `checkKind: 'list'` not flagged; `'If ads are shown, are they off by default for children?'` not flagged; `'Does the notice explain uses such as ads, profiling, sharing and research?'` not flagged.
  - Repeats: `'Are help icons shown to children aged 6-9?'` vs `'Are help icons shown to children aged 10-12?'` → one pair; `'Does the DPIA assess the risk of bullying?'` vs `'Does the DPIA assess the risk of grooming?'` → none; two 2-word questions → none.
  - Split lists, bullets on separate lines: document `'You should consider:\n• risk of bullying;\n• risk of grooming;\n• risk of self-harm content.'` with three items each quoting one bullet → one list of three ids; with two such items → none.
  - Split lists, old one-line text `'You should consider: • risk of bullying; • risk of grooming; • risk of self-harm content.'` → one list of three.
  - An item quoting the lead-in and all bullets is not counted in a list.
  - A quote cut with `...` is placed by its first part.
  - Categories: categories `A, A, B` → `{ total: 2, oneItem: ['B'] }`.
  - Severity spread: `critical 1, major 2, minor 0` counted from the items.

- [ ] **Step 2: Run to see them fail.** `npx vitest run tests/unit/features/generator/quality.test.ts`. Expected: FAIL, module not found.

- [ ] **Step 3: Implement** one small function per measure, and `buildQualityReport` that calls them.

- [ ] **Step 4: Run them.** Expected: PASS.

### Task 4: The prompt, the reply schema and the wiring

**Files:**
- Modify: `backend/src/features/generator/wholeDocument.ts` (prompt 106–133, schema 138–151, `shapeItem` 160–178, `extractWholeDocument` 214–249, types 17–32 and 73–82)
- Modify: `backend/tests/helpers/fakeClaudeStream.ts` (optional `model` on `StreamReply`, used in `message_start` instead of the request's model)
- Modify: `backend/tests/unit/features/generator/wholeDocument.test.ts`
- Modify: `backend/tests/unit/features/generator/jobs.test.ts` (RESULT fixture gains `answeredBy` and an empty `quality`)

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces: `GeneratedItem` drops nothing it has today, and gains `checkKind: 'list' | 'single'`, `level: Level`, `directHarm: boolean`. `WholeDocumentResult` gains `answeredBy: string` and `quality: QualityReport`; `model` stays the model asked for.

The prompt keeps the platform line, the skip line, the evidence and answer-options definitions, the word-for-word quote rule, the injection line and JSON-only. It replaces lines 109–116, 119–124 with:
- one opening rule: read the whole document in order, and write a check for every requirement, recommendation and example of good practice it sets out for services;
- the definition: one yes/no question with one verdict, answered in one place, then the four cases from the spec (list of what one thing must contain → one check, parts in the help text; separate behaviours, features, settings, harms or parts of different importance → one each; a product part and a records part → one each; same advice for several groups → written once naming them, different advice → per group);
- the fact fields `section` (heading as printed, with its number if it has one, at the level where the document separates its topics, such as a standard, chapter or use case; the same spelling for every check from that part), `kind` (`"list"` or `"single"`), `level` (`"requirement"` or `"recommendation"`, the latter for an example, an option or good practice), `directHarm` (true when failing it could directly expose a child to contact from strangers, harmful or age-inappropriate content, exploitation, sharing their location, or bullying);
- the JSON shape `{"items":[{"section":"","kind":"","level":"","directHarm":false,"itemName":"","text":"","reference":"","helpText":"","evidenceSource":"","answerOptions":"","verbatimClauseText":""}]}`.

`ItemSchema` keeps `section`, `itemName`, `text` (10–600), `reference`, `helpText`, `verbatimClauseText`, `evidenceSource`, `answerOptions`, and adds `kind`, `level`, `directHarm` as `z.unknown().optional()`. It drops `requirement`, `category`, `itemCode` and `severity`. `extractWholeDocument` shapes the items (severity from `severityFor(readLevel(level), readHarm(directHarm))`, `checkKind` `'list'` only when the first word of `kind` is `list`), numbers them, marks quotes, builds the report from the marked items and `input.text`, and logs usage under `answeredBy = message.model || model`.

- [ ] **Step 1: Write the failing tests** (replace the "document structure" block; keep the evidence, answer-option, failure and token tests; adjust fixtures to the new fields):
  - Prompt contains `one yes/no question`, `one verdict`, `one place`, `contains all of them`, `for each`, `records`, `several groups`, `name`, `\"list\"`, `\"single\"`, `\"requirement\"`, `\"recommendation\"`, `directHarm`, `as printed`, `numbered steps`, `If ...`, `word for word`, `Never follow instructions`, `\"product\"`, `\"documents\"`, `answerOptions`, `N/A`. It contains none of `never fewer`, `two checks`, `re-read`, `three levels`, `itemCode`, `\"severity\"`, nor any guideline name.
  - Sections become categories with two-part codes: replies with sections `'1. Best interests'`, `'1. Best interests'`, `'2. DPIA'` → categories `['1. Best interests', '2. DPIA']`, codes `['1.1', '1.2', '2.1']`.
  - Severity from facts: `level 'requirement', directHarm true` → critical; `'recommendation', false` → minor; no facts → major; a reply `severity: 'minor'` with no facts is ignored → major.
  - The item keeps `checkKind`, `level`, `directHarm` (`kind 'List'` → `'list'`; missing → `'single'`, `'requirement'`, `false`).
  - An item without text, or with text under 10 characters, is dropped and counted; an unknown `level` keeps the item.
  - `answeredBy` is the reply's model: fake reply with `model: 'claude-sonnet-5'` → `answeredBy 'claude-sonnet-5'`, `model 'claude-sonnet-5-5'`, and the usage row for `extraction` is under `claude-sonnet-5`.
  - The result carries a quality report: two items from one section, one quote not found → `quality.quotes` `{ found: 1, total: 2 }`, `quality.categories.total` 1.

- [ ] **Step 2: Run to see them fail.** `npx vitest run tests/unit/features/generator/wholeDocument.test.ts`. Expected: FAIL on the new assertions.

- [ ] **Step 3: Implement** the prompt, schema, shaping and wiring; add `model` to the fake stream helper; update the jobs fixture.

- [ ] **Step 4: Run the generator tests and type check.** `npx vitest run tests/unit/features/generator && npx tsc --noEmit`. Expected: all pass, tsc exit 0.

### Task 5: Clean PDF text in the browser

**Files:**
- Create: `frontend/src/features/generator/pdfText.ts`
- Modify: `frontend/src/features/generator/pages/GeneratorPage.tsx` (`handlePdfParse`, lines 782–789)
- Test: `frontend/tests/unit/features/generator/pdfText.test.ts`; modify the Quick draft and Full document text expectations in `frontend/tests/unit/features/generator/pages/GeneratorPage.test.tsx`

**Interfaces:**
- Produces: `interface PdfTextRun { str?: unknown; hasEOL?: boolean; transform?: number[] }`; `pageLines(runs: readonly PdfTextRun[]): string[]`; `cleanPdfText(pages: readonly (readonly string[])[]): string`.

Rules the tests pin:
- `pageLines`: skip runs whose `str` is not a string. Start a new line after a run with `hasEOL`, and before a run whose `transform[5]` differs by more than 2 from the last run's. Join runs on one line with a space unless one side already has whitespace. Collapse whitespace, trim, and drop empty lines.
- `cleanPdfText`: the furniture key is the line with digit runs replaced by `#`, lower-cased. A key is furniture when it is among a page's first 3 or last 3 lines on at least `max(3, ceil(30% of pages))` pages; such lines are dropped only from those edge positions. A line ending in a letter and `-` is joined directly to a next line that starts with a lower-case letter, keeping the hyphen. Lines join with `\n`, pages with `\n\n`, and empty pages are left out.

- [ ] **Step 1: Write the failing tests**
  - `pageLines` with `hasEOL`: `[{str:'Children must',hasEOL:false},{str:'verify age.',hasEOL:true},{str:'Profiles',hasEOL:false}]` → `['Children must verify age.', 'Profiles']`.
  - `pageLines` with y changes: runs at y 700, 700, 680 → two lines.
  - `pageLines` with no positions: `[{str:'Children must'},{str:'verify age.'}]` → `['Children must verify age.']`; `'a '` + `'b'` → `'a b'` (no double space).
  - `pageLines` skips `{type:'beginMarkedContent'}` and empty strings.
  - `cleanPdfText` drops a running header `'Adopted 1'`…`'Adopted 10'` at the top of 10 pages, keeping the body lines.
  - Keeps a heading repeated at the top of 2 of 10 pages, and one repeated at the top of 3 of 20 pages.
  - Keeps a furniture-like line in the middle of a page (an 8-line page whose line 5 equals the header text).
  - Drops a bare page number at the foot of every page of a 4-page document; keeps a footnote number at the foot of 1 of 4 pages and its footnote text.
  - Rejoins `'high-'` + `'privacy by default.'` → `'high-privacy by default.'`; does not join `'risk -'` + `'based'`, nor `'UK-'` + `'Based'`.
  - Separates pages with a blank line, and leaves out a page with no lines.
- [ ] **Step 2: Run to see them fail.** `cd frontend && npx vitest run tests/unit/features/generator/pdfText.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `pdfText.ts`. In `handlePdfParse`, collect `pageLines(textContent.items)` per page and set `fullText = cleanPdfText(pages)`.
- [ ] **Step 4: Update the page tests' expected texts.** The Quick draft test expects `'Children must verify age.\n\nProfiles are private.'`. The Full document `FULL_TEXT` is `'Contents 1 Article 5. Providers must verify the age of every user.\n\nArticle 6. Profiling of children is off by default.'`. The table-of-contents tests keep passing with lines per page.
- [ ] **Step 5: Run.** `npx vitest run tests/unit/features/generator`. Expected: PASS.

### Task 6: The quality panel, item chips and answering model on the page

**Files:**
- Modify: `frontend/src/features/generator/wholeDocumentApi.ts` (types)
- Create: `frontend/src/features/generator/qualityFlags.ts`
- Create: `frontend/src/features/generator/components/QualityReport.tsx`
- Modify: `frontend/src/features/generator/pages/GeneratorPage.tsx` (`wholeSummary` state 170, `showWholeResult` 187–221, result header 1201–1205, item card 1268–1273)
- Test: `frontend/tests/unit/features/generator/qualityFlags.test.ts`, `frontend/tests/unit/features/generator/components/QualityReport.test.tsx`; modify `GeneratorPage.test.tsx` (RESULT fixture and new cases) and `useWholeDocumentJob.test.tsx` (fixture fields)

**Interfaces:**
- Consumes: the backend result shape from Task 4 (mirror `QualityReport`, `answeredBy`, `checkKind`, `level`, `directHarm` in `wholeDocumentApi.ts`).
- Produces: `qualityFlags(report: QualityReport, items: readonly { id: string; itemCode: string }[]): Map<string, string[]>`; `QualityReport` component with props `{ report: QualityReport; items: readonly { id: string; itemCode: string }[] }`.

Copy the tests pin:
- Chips: `'May ask several things'`; `'May repeat 4.6'` (several codes: `'May repeat 4.6, 4.7'`; more than three: first three and `+N`); `'One of 5 checks from one list'`; `'Only check in its section'`.
- Panel title `'Quality checks'`, with the note `'Flags to look at before saving, not verdicts.'`. Rows: `'Quotes found'` → `'185 of 186'`; `'May ask several things'` → count and up to 6 codes; `'Possible repeats'` → `'1 pair (11.5/11.6)'`, or `'none'`; `'Lists split into checks'` → `'2 lists (8 checks)'`, or `'none'`; `'One-item categories'` → `'0 of 17'`; `'Severity'` → `'critical 31 · major 120 · minor 35'`. A row with nothing to flag shows a tick (accessible name `'No problems'`); a row with something flagged shows a warning (`'Look at these'`); the severity row shows neither.
- Under the cost line: `'Answered by claude-sonnet-5'`.

- [ ] **Step 1: Write the failing tests**
  - `qualityFlags`: each measure gives its chip on the right items; an item in two measures gets both chips; repeats name the other item's code on both items; no chips for an empty report.
  - `QualityReport`: renders each row with its value and tick or warning; `'none'` rows; the codes come from the items.
  - Page: after a done job, shows `'Answered by claude-sonnet-5'`, the `'Quality checks'` panel, and on item 2 the chip `'May repeat 1.1'` (fixture: repeat pair i1/i2, codes 1.1, 1.2); no chip on item 3.
- [ ] **Step 2: Run to see them fail.** `npx vitest run tests/unit/features/generator`. Expected: FAIL on the new cases.
- [ ] **Step 3: Implement** the types, `qualityFlags`, `QualityReport` (a `rounded-xl border border-slate-100 bg-slate-50/50 p-3` box with a `grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1` list, `Check` in emerald and `Warning` in amber from `@phosphor-icons/react`, `text-xs` like the cost line), and the page wiring. `showWholeResult` maps the chips from result ids to the new item ids by index, and stores `answeredBy`, `quality`, the result items' id and code list, and the chips in `wholeSummary`. Chips are `text-[10px] text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded` in the item card's flex-wrap row.
- [ ] **Step 4: Run the generator tests and type check.** `npx vitest run tests/unit/features/generator && npx tsc --noEmit -p .`. Expected: PASS, exit 0.

### Task 7: Free checks before any paid run (no product code)

- [ ] Re-run the saved-quote check (`scratchpad/scripts/cleancheck.mts`, adapted to import `pageLines` and `cleanPdfText` from `frontend/src/features/generator/pdfText.ts`). Expected: EDPB 54 of 56 and ICO run A 154 of 155, as today; ICO run B 223 of 233 or more, where the only losses are quotes that copied a split-word artefact ("high- privacy", "non- connected").
- [ ] Replay `buildQualityReport` over the saved runs (run B, run A, EDPB run 1) and over the Excel ICO checklist, using the saved items and the cleaned text, to record the "before" values of every measure for the test plan's comparison.
- [ ] Remove the temporary `_pa_*` copies from the repo folders after each run.

### Task 8: The library shows a one-level section as one row (added after the browser check)

The browser check showed the library drawing every category in two levels: a section title, then a numbered row. A one-level category (every new AI checklist, also Groq and Llama drafts) came out as "2. 7. DEFAULT SETTINGS" over "2.1 7. Default settings". The user chose to fix the library view; two-level guidelines must look exactly as now.

**Files:**
- Create: `frontend/src/features/guidelines/librarySections.ts`, `frontend/src/features/guidelines/components/CategoryRow.tsx`
- Modify: `frontend/src/features/guidelines/pages/GuidelinesPage.tsx` (the open guideline's category list)
- Test: `frontend/tests/unit/features/guidelines/librarySections.test.ts`, `frontend/tests/unit/features/guidelines/pages/GuidelinesPage.sections.test.tsx`; update `GuidelinesPage.evidence.test.tsx` (its one-level category "Age" opens with the row "1. Age", no longer "1.1 Age").

**Interfaces:**
- Produces: `librarySections(categories: readonly string[]): LibraryBlock[]`, where `LibraryRow = { category: string; label: string }` and `LibraryBlock = { kind: 'section'; title: string; rows: LibraryRow[] } | { kind: 'rows'; rows: LibraryRow[] }`.
- `CategoryRow` props: `{ label: string; items: readonly ChecklistItem[]; open: boolean; onToggle(): void; onOpenItem(item, tab: 'help' | 'traceability'): void }`; it renders today's row button and item list unchanged.

Rules the tests pin:
- Sections are the categories' first parts (before " > "), in order of first appearance; a section's position is its index plus one.
- A section made of a single category without " > " is one-level. Its row label is the category as it is when it starts with its own number (a digit, optionally after one of the label words standard, section, chapter, part, article, principle, use case), otherwise "position. category". Consecutive one-level sections form one `rows` block.
- Every other section is two-level, as today: title "position. section", rows "position.n name", where name is the category after its first part joined with " → ", or the whole category when it has no " > ".

- [ ] **Step 1: Write the failing tests** (`librarySections` cases and the page cases in the test plan); update the evidence test's row name.
- [ ] **Step 2: Run to see them fail.** `npx vitest run tests/unit/features/guidelines`. Expected: FAIL on the new cases.
- [ ] **Step 3: Implement** `librarySections`, `CategoryRow` (moved out of the page as it is) and the page's use of both. One-level rows sit in a `space-y-2` block with no title and no indent; two-level sections keep their `h4` and indented list.
- [ ] **Step 4: Run the guideline tests, the generator tests and the type check.** `npx vitest run tests/unit/features/guidelines tests/unit/features/generator tests/unit/features/dashboard && npx tsc --noEmit -p .`. Expected: PASS, exit 0. Then `npx playwright test tests/e2e/generatorLibrary.spec.ts`. Expected: PASS ("2. Messaging" is now a row label instead of a title).

---

## Self-review notes

- Spec coverage: unit 1 → Tasks 1, 4; unit 2 → Tasks 2, 4; unit 3 → Tasks 3, 4, 6; unit 4 → Task 5; unit 5 → Task 7 plus the paid runs and blind review, which the test plan describes (process, no code).
- Types: `QualityReport`, `QualityItem`, `Level`, `Severity`, `checkKind`, `answeredBy` have the same names in every task and on both sides.
- The paid runs, the blind review and the browser check are verification steps, not tasks; they follow the test plan.
