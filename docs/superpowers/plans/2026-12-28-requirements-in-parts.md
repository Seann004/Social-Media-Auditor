# Requirements in Parts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Step one of the two-step extraction lists a long guideline's requirements part by part, so no single reply overflows its 64,000-token limit.

**Architecture:** A short sections request returns the document's top-level headings, each with the first words of its section. Code finds those starts in the text and groups whole sections into parts of at most 60,000 characters; it falls back to cutting at paragraph breaks. Each part is sent with the unchanged step-one instructions plus a part line, three at a time. The replies are joined in order and numbered R1… across the document.

**Tech Stack:** TypeScript, Anthropic SDK (streamed, via sendStep), zod, vitest with the fake Claude server.

**Spec:** C:\Users\den51\.claude\plans\spicy-moseying-biscuit-of-dca88e00-1b06-4143-828c-1435d9a3c95a.md

## Global Constraints

- PART_MAX_CHARS = 60_000; PART_CONCURRENCY = 3.
- Sections request: effort 'low', max tokens 8_000, timeout 5 minutes, recorded under "extraction".
- A document of 60,000 characters or less makes no sections request; it is one part, as today.
- Every character of the text lands in exactly one part, in order (concatenating the parts gives the text back).
- buildRequirementsPrompt is unchanged; the part line goes in the user message only.
- No guideline, company or platform is named in any instruction.

## Review Focus

1. A heading start that appears twice in the text (once in a contents page, once in the body): it is matched at its first occurrence after the previous section's start, so the order of sections holds.
2. The sections reply is broken, empty or refused: code falls back to cutting at paragraph breaks, with no second paid request, and the run goes on.
3. One part fails while others succeed: the run fails with that part's reason and no partial list.
4. A text with no paragraph breaks longer than one part: it is cut at the last space before the limit, or hard-cut at the limit.
5. Unicode in starts (curly quotes, dashes, ligatures): matched through normaliseForMatch with an index map back to the original text.

---

### Task 1: Cutting text into parts

**Files:** Create `backend/src/features/generator/parts.ts`; Test `backend/tests/unit/features/generator/parts.test.ts`.

**Interfaces — Produces:**
- `interface SectionStart { heading: string; start: string }`
- `interface Part { text: string; section: string }` (section = heading the part starts in; '' when unknown)
- `locateSections(text: string, starts: readonly SectionStart[]): { heading: string; at: number }[]`: positions in the original text, increasing; unfound or out-of-order starts are left out.
- `splitIntoParts(text: string, sections: readonly { heading: string; at: number }[], maxChars: number): Part[]`
- `splitBySize(text: string, maxChars: number, section?: string): Part[]`: cuts at the last blank line before the limit, else the last line break, else the last space, else hard.

- [ ] Step 1: write tests. Concatenated parts equal the text; no part exceeds maxChars; whole sections are grouped; a long section is cut and every piece keeps its heading; text before the first heading is a part with section ''; a duplicated start is found after the previous one; curly-quote and whitespace differences are matched; no breaks gives a hard cut.
- [ ] Step 2: run, expect FAIL (module missing).
- [ ] Step 3: implement. locateSections builds a loose copy of the text (each char through normaliseForMatch, whitespace runs collapsed to one space) with an array mapping loose index to original index, then searches each normalised start from the previous match.
- [ ] Step 4: run, expect PASS.

### Task 2: The sections request

**Files:** Modify `backend/src/features/generator/requirements.ts` and `config.ts`; Test `requirements.test.ts`.

**Interfaces — Produces:** `buildSectionsPrompt(): string`; `readSections(content: unknown): SectionStart[]` (broken entries dropped; a missing list gives []).

The prompt asks for the top-level headings, the level where the document separates its topics (a standard, chapter or use case), in order. For each, it asks for the heading as printed and `start`: the first 8 to 15 words of the section, copied word for word, beginning with the heading. It carries the skip rule (contents pages, forewords, introductions, glossaries) and the quoted-material rule, and asks for JSON `{"sections":[{"heading":"","start":""}]}`.

- [ ] Tests: prompt content; readSections reads good entries, drops broken ones, and a missing list gives [].
- [ ] Red, implement, green.

### Task 3: listRequirements per part

**Files:** Modify `requirements.ts`, `config.ts`; Modify `backend/tests/helpers/fakeClaudeStream.ts` (add `respond(fn: (body) => FakeAnswer | undefined)`, tried before the queue, so parallel requests are answered by content); Test `requirements.test.ts`.

**Interfaces:** listRequirements keeps its signature and its RequirementsResult; inputTokens and outputTokens now sum every request. Add `parts: number` to RequirementsResult.

Flow:
1. If text.length <= PART_MAX_CHARS → one part `{text, section: ''}`.
2. Otherwise, the sections request (a failure of any kind, or an unreadable reply, means no sections, and its tokens still count when known) → locateSections → splitIntoParts; with fewer than two located sections → splitBySize.
3. Each part is sent with buildRequirementsPrompt and the user message `This is part N of M of the document; it starts in the section: X.` (the line is left out when M is 1; "an unnamed opening part" is used when the section is '') followed by `<document>…</document>`, three at a time, keeping order.
4. Each reply goes through readRequirements' entry parsing; the lists are joined in part order and numbered R1… after joining; dropped entries are summed.
5. Any part failure rethrows its WholeDocumentError (credit, rate, declined, cut_short, unreadable).

- [ ] Tests (see the test plan): short document makes one request with no part line; a long document makes a sections request and then parts; numbering runs across parts in document order even when replies arrive out of order; tokens summed; a failing sections request falls back to size parts; a failing part fails the run; usage rows are recorded per request.
- [ ] Red, implement, green. Existing step-one tests keep passing (short DOC).

### Task 4: The run and the estimate

**Files:** `wholeDocument.ts` (no behaviour change; the existing three-request token test is adapted only if it needs to be); frontend `wholeDocumentApi.ts` and its test.

estimateWholeDocumentCost adds the sections request for documents over 60,000 characters (input of the whole text plus about 1,000 output tokens) and about 1,500 input tokens of instructions per part.

- [ ] Frontend test: the EDPB estimate (213,000 characters) rises by roughly $0.15 to a new pinned figure; an empty document still gives a few cents; a 60,000-character document adds no sections cost.
- [ ] Red, implement, green. Run backend generator unit and integration tests, frontend generator tests, and both tsc.
