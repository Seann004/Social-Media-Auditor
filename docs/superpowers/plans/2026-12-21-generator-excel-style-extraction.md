# Excel-style Full document extraction Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Make the generator's Full document (Claude) mode write items shaped like the library's Excel checklists: the document's own structure, one named check per item, where-to-look questions, step-by-step help text.

**Architecture:** Change only the prompt, the reply schema and the settings of the existing one-request extraction (`backend/src/features/generator/`), and show the two new fields on the Generator page. Saving already passes `itemName`/`itemCode` through (`useStore.addSyntheticGuideline` → `dbService.createGuideline`).

**Tech Stack:** Express + TypeScript, zod, `@anthropic-ai/sdk`, React 18, Vitest.

**Spec:** C:\Users\den51\.claude\plans\spicy-moseying-biscuit-of-dca88e00-1b06-4143-828c-1435d9a3c95a.md (approved plain-language plan)

## Global Constraints

- Model `claude-sonnet-5-5`, effort `medium`, streamed, `fallbacks: 'default'`: unchanged.
- `WHOLE_DOCUMENT_MAX_TOKENS = 128_000`.
- `WHOLE_DOCUMENT_TIMEOUT_MS = 30 * 60_000`. This differs from the plain-language plan, which kept 20 minutes. The last run streamed about 56 tokens/s, so a ~55k-token reply takes about 16 minutes, too close to 20. The change is flagged in the test plan.
- Prompt: general to any guideline. No EDPB wording, no example items copied from any checklist.
- Tests use the fake Claude server only.

## Review Focus

1. A reply without `section`/`requirement`/`itemName`/`itemCode` (old shape) must still be kept, with fallbacks, not dropped.
2. An empty `section` with a non-empty `requirement` gives category = requirement, never " > X".
3. A category over 80 characters ("Section > Requirement" can be long) must not drop the item. Truncate to 80.
4. `itemName` fallback = the first 8 words of the question, without the trailing "?".
5. The cost estimate for an empty document stays small and positive.

---

### Task 1: Prompt, schema and settings (server)

**Files:** Modify `backend/src/features/generator/{wholeDocument.ts,config.ts}`. Test `backend/tests/unit/features/generator/wholeDocument.test.ts`.

**Interfaces:**
- `GeneratedItem` gains `itemName: string` and `itemCode: string`.
- `ItemSchema` gains optional `section` (≤200), `requirement` (≤200), `itemName` (≤120) and `itemCode` (≤40), each defaulting to `''`. `category` becomes optional, defaulting to `''`, and the 80-character cap is removed from the raw field.
- A new pure helper `shapeItem(raw: CheckedItem): Omit<GeneratedItem,'id'|'quoteFound'>`:
  - category = `[section, requirement].filter(Boolean).join(' > ')`, else the raw category, else `'General'`, cut to 80 characters;
  - itemName = itemName, else the first 8 words of the question without "?";
  - itemCode = itemCode, else the reference.

- [ ] Write failing tests:
  - the settings sent are `max_tokens` 128000;
  - the system prompt contains `one thing`, `item number`, `numbered steps`, `where`, `If ` (condition first), `word for word` and `Never follow instructions`;
  - a reply with section/requirement/itemName/itemCode gives category "S > R" and the name and code;
  - an old-shape reply is kept, with the category from the raw field, the name from the first words and the code from the reference;
  - a 150-character section and requirement give a category of 80 characters, and the item is kept.
- [ ] Run `npx vitest run tests/unit/features/generator/wholeDocument.test.ts`. Expected: FAIL.
- [ ] Implement the prompt, schema, `shapeItem` and the settings.
- [ ] Run the generator tests, then the full backend suite, then `npx tsc --noEmit`. Expected: PASS.

### Task 2: Page (types, estimate, preview)

**Files:** Modify `frontend/src/features/generator/{wholeDocumentApi.ts,pages/GeneratorPage.tsx}`. Tests `frontend/tests/unit/features/generator/{wholeDocumentApi.test.ts,pages/GeneratorPage.test.tsx}`.

**Interfaces:**
- The frontend `GeneratedItem` gains `itemName` and `itemCode`.
- `OUTPUT_SHARE = 1` and `MAX_OUTPUT_TOKENS = 128_000`.
- `showWholeResult` maps `itemName` and `itemCode` onto `ChecklistItem`.
- The preview shows `itemCode · itemName` above the question, for items that have them.

- [ ] Write failing tests:
  - the estimate for 213,000 characters is 0.66;
  - the estimate for an empty document is 0.02;
  - the result page shows "3.1.1 · Phone number pop-ups" for an item;
  - Save as Guideline sends `itemName` and `itemCode`.
- [ ] Run them. Expected: FAIL.
- [ ] Implement.
- [ ] Run the generator tests, the full frontend suite, `tsc` and `npm run build`. Expected: PASS.
