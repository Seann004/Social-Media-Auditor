# Extraction progress bar Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** While a Claude "Full document" run is going, the Generator page shows the real current step, a progress bar and an estimate of the time left.

**Architecture:** The run reports its step through an `onProgress` callback. The job store keeps the latest report on the running job's view, which the page already polls every 3 seconds. A pure frontend helper turns the report, the elapsed time and the document length into a percentage, a step label and the time left, and the waiting screen draws them.

**Tech Stack:** Express/TypeScript (vitest, fake Claude server), React 18 + Vite (vitest, Testing Library), Tailwind.

**Spec:** C:\Users\den51\.claude\plans\spicy-moseying-biscuit-of-dca88e00-1b06-4143-828c-1435d9a3c95a.md (approved 1 Jan 2027).

## Global Constraints

- No change to any Claude request: same prompts, same count, same cost.
- Finished and failed job views stay exactly as now; only the running view gains `progress`.
- The bar never shows more than 95% before the run is done.
- Light design only (the Generator page has no dark mode); it has to work at phone width.
- Calibration from real runs: ICO 234,314 characters took 443 s; EDPB 206,115 took 285 s; CSEA 125,925 took 331 s.

## Review Focus

1. A short document, read in one part, has no sections or merge step. Expected: the bar skips them, the step row hides them, and the bar still reaches the writing step's share.
2. A run picked up after leaving the page. Expected: the clock counts from the server's start time, and the bar shows the server's step at the first status answer.
3. A run slower than expected. Expected: "almost done", never a negative or zero time.
4. A long run stuck in one step for minutes (writing). Expected: the bar creeps inside that step but never past 90% of the step's share.
5. A progress report arriving after the job has finished (a late callback). Expected: the finished view is not overwritten.

---

### Task 1: The run reports its step (backend)

**Files:**
- Create: `backend/src/features/generator/progress.ts`
- Modify: `backend/src/features/generator/requirements.ts` (`listRequirements`, `partsOf`), `backend/src/features/generator/wholeDocument.ts` (`extractWholeDocument`)
- Test: `backend/tests/unit/features/generator/requirements.test.ts`, `backend/tests/unit/features/generator/wholeDocument.test.ts`

**Interfaces:**
- Produces:
  - `type RunStep = 'sections' | 'reading' | 'merging' | 'writing' | 'reviewing'`
  - `interface RunProgress { step: RunStep; stepStartedAt: string; partsDone: number; partsTotal: number; inParts: boolean }` (`inParts` means the document is read in parts, so it has the sections and merge steps)
  - `type OnProgress = (progress: RunProgress) => void`
  - `listRequirements(input & { onProgress?: OnProgress }, deps)` and `extractWholeDocument(input & { onProgress?: OnProgress }, deps)`

- [ ] **Step 1: Write the failing tests.**
  - "reports sections, reading with 0 of N, each part as it finishes, then merging, for a long document": the steps are in that order, `partsDone` rises from 0 to N, `partsTotal` is N, and `inParts` is true.
  - "reports reading 0 of 1 then 1 of 1 for a short document, with no sections or merging": `inParts` is false.
  - "reports writing then reviewing after the list": in `extractWholeDocument`, the last two reports are `writing` and `reviewing`.
  - "runs as before without onProgress".
- [ ] **Step 2: Run the tests to see them fail.**
  Run: `cd backend && npx vitest run tests/unit/features/generator/requirements.test.ts tests/unit/features/generator/wholeDocument.test.ts`
  Expected: the new tests fail.
- [ ] **Step 3: Implement.** A `report(step, parts)` helper builds the report with `stepStartedAt = new Date().toISOString()` when the step changes. Inside `inOrder`, a part counter is bumped when each part resolves.
- [ ] **Step 4: Run the tests to see them pass.** Expected: all generator tests pass.

### Task 2: The job keeps the latest step (backend)

**Files:**
- Modify: `backend/src/features/generator/jobs.ts`, `backend/src/features/generator/routes.ts`
- Test: `backend/tests/unit/features/generator/jobs.test.ts`

**Interfaces:**
- Consumes: `RunProgress`, `OnProgress` from Task 1.
- Produces:
  - `GeneratorJobsDeps.run: (input: JobInput, onProgress: OnProgress) => Promise<WholeDocumentResult>`
  - The running `JobView` gains `progress?: RunProgress`.

- [ ] **Step 1: Write the failing tests.**
  - "shows the latest progress on the running view";
  - "a finished view has no progress";
  - "a progress report after the run finished does not change the finished view";
  - "a progress report for a job that was forgotten is ignored".
- [ ] **Step 2: Run them to see them fail.** Run: `npx vitest run tests/unit/features/generator/jobs.test.ts`
- [ ] **Step 3: Implement.** The callback replaces the record only while its view is running. routes.ts passes `onProgress` to `extractWholeDocument`.
- [ ] **Step 4: Run the generator unit and integration tests, and `npx tsc --noEmit`.** Expected: all pass, type check clean.

### Task 3: The progress estimate (frontend helper)

**Files:**
- Create: `frontend/src/features/generator/runProgress.ts`
- Modify: `frontend/src/features/generator/wholeDocumentApi.ts` (the `RunProgress` type, and `progress?` on the running `JobView`)
- Test: `frontend/tests/unit/features/generator/runProgress.test.ts`

**Interfaces:**
- Produces `estimateRunProgress({ progress?: RunProgress; elapsedMs: number; chars: number; nowMs: number }) => { percent: number; label: string; timeLeft: string; steps: { key: RunStep; label: string; state: 'done' | 'current' | 'waiting' }[] }`.

**Values pinned by the spec:**
- Weights: sections 0.03, reading 0.45, merging 0.04, writing 0.30, reviewing 0.18. When `inParts` is false, sections and merging are dropped and the rest scaled to 1.
- Within reading, the bar moves by `partsDone / partsTotal`.
- Within every step, it also creeps with the time spent in the step (`nowMs − stepStartedAt`) against that step's expected duration (weight × expected total), up to 90% of the step.
- Overall cap: 95%. With no progress yet, the bar is at 0%.
- Expected total seconds = 150 + chars / 1000.
- Time left:
  - while under 10%, it's the expected total minus the elapsed time;
  - after that, it's elapsed × (1 − p) / p;
  - 15 s or less, or below zero: "almost done";
  - under 60 s: "under a minute";
  - otherwise "about N min left", with N rounded.
- Labels:
  - no progress yet: "Starting…";
  - sections: "Finding the guideline's sections";
  - reading in parts: "Reading the guideline: K of N parts done";
  - reading one part: "Reading the guideline";
  - merging: "Merging repeated requirements";
  - writing: "Writing the checks";
  - reviewing: "Reviewing the checks".
- Step row labels: "Find sections", "Read", "Merge repeats", "Write checks", "Review".

- [ ] **Step 1: Write the failing tests.** Exact percentages for each step, part progress, the creep cap, the 95% cap, a short document's weights and step row, each time-left wording, and every label.
- [ ] **Step 2: Run them to see them fail.**
- [ ] **Step 3: Implement as a pure function.**
- [ ] **Step 4: Run them to see them pass.**

### Task 4: The waiting screen and the job hook (frontend)

**Files:**
- Modify: `frontend/src/features/generator/useWholeDocumentJob.ts`, `frontend/src/features/generator/components/WholeDocumentStart.tsx` (`WholeDocumentProgress`), `frontend/src/features/generator/pages/GeneratorPage.tsx`
- Test: `frontend/tests/unit/features/generator/useWholeDocumentJob.test.tsx`, `frontend/tests/unit/features/generator/components/WholeDocumentStart.test.tsx`

**Interfaces:**
- The running state becomes `{ kind: 'running'; startedAt: number; progress?: RunProgress }`. A running status answer sets `startedAt = Date.parse(view.startedAt)` and `progress`.
- The waiting screen's props become `WholeDocumentProgress({ startedAt, progress?, chars })`.

- [ ] **Step 1: Write the failing tests.**
  - The hook keeps the server's start time and progress from a running answer.
  - The waiting screen shows the step label, a `progressbar` with `aria-valuenow`, "so far" and the time-left text.
  - The step row marks done, current and waiting steps.
  - A short document hides "Find sections" and "Merge repeats".
- [ ] **Step 2: Run them to see them fail.**
- [ ] **Step 3: Implement.**
  - The bar is a `div` with `role="progressbar"`, styled `bg-blue-600` on a `bg-blue-100` track.
  - The step row is `flex flex-wrap`.
  - The spinner is removed.
  - The title stays "Reading the whole document…", without the clock, which moves to the time line.
  - The note about leaving the page stays.
  - GeneratorPage passes `pendingFull.text.length` as `chars`.
- [ ] **Step 4: Run the generator tests and `npx tsc --noEmit -p .`** Expected: all pass, type check clean.
- [ ] **Step 5: Browser check with the fake Claude** (`scripts/browsercheck3.mts` with delays per request), at desktop and 375 px. Check that the bar moves through every step, and picks up again after leaving the page.
