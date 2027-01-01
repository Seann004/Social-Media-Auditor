# Assign Work And Auditor Results Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The head auditor assigns checklist items to auditors by section, each auditor does and submits only their own part, and the head auditor sees every auditor's result.

**Architecture:** One new server feature, `backend/src/features/assignments/`, owns who does what, whose part is submitted and which answers count. Pure functions decide; `dbService.ts` and the routes ask them. Undivided projects take today's path. Two new website features render the two tabs, so `AuditPage.tsx` only mounts them.

**Tech Stack:** TypeScript, Express 4, zod, Supabase (Postgres), React 18, zustand, Tailwind 3, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2027-01-02-assign-work-and-auditor-results-design.md`

## Global Constraints

- Base branch: the finished `feat/ai-audit-roles` (only auditors run AI checks, only head auditors set them up). New branch `feat/assign-work` in its own worktree.
- A project with `workDivided = false` behaves as today, apart from Task 1 and the removal lock in Task 4.
- A database without migration 022 counts as undivided, and `GET /projects/:id/work` answers `{ available: false }`. The website hides both tabs then, and on a 404 from an older server.
- Every rule is enforced on the server. The website only mirrors it.
- Head auditor of the project only (`requireProjectOwner`) for saving work, reading all results and sending parts back.
- Files under 400 lines; no new logic in `AuditPage.tsx` beyond mounting and passing data.
- `DESIGN.md`: one light theme, no dark mode. Check 390, 768 and 1280 px.
- No paid AI call in any test or check. No push without the user's yes.

## Review Focus

- Two auditors submit the last two parts at the same moment: the project moves to review once, and is not left waiting.
- The head auditor saves from a tab opened before another save: refused with "Someone changed the work meanwhile. Reload to see it.", and nothing is written.
- An auditor has the page open while an item is taken away: their next save is refused with "This item is not assigned to you any more.", and what they typed stays on screen.
- An auditor in a divided project with no items: a page that says so, without a Submit button.
- A shared item with a linked item that another auditor holds: nothing is filled in for the other auditor.

---

### Task 1: The AI only suggests

**Files:**
- Modify: `backend/src/features/evidence/{auditData,appAuditStore,appAuditMoves,appAuditEnd,evidenceNotices,routesTestKit}.ts`, `frontend/src/features/evidence/barStatus.ts`, `frontend/src/features/evidence/components/{WholeAudit,AuditProgress}.tsx` (wording)
- Delete: `backend/src/features/evidence/autoAnswers.ts`, `backend/tests/unit/features/evidence/autoAnswers.test.ts`
- Test: `applyAnswer.test.ts`, `decisions.test.ts`, the `appAudit*` unit tests, `evidenceNotices` test, `AuditPage.filledByAi.test.tsx`

**Interfaces:**
- `applyAnswer(input)` keeps its signature. It writes only the row of `input.userId`.
- `AuditData` loses `fillAnswer` and `withdrawFill`. The stored audit state keeps `filled` (always 0 for new audits) so that older audits still read.

- [ ] Failing tests: accept with two auditors leaves the other row's result, findings, notes and photos as they were; override the same; the deciding auditor's empty findings get the suggestion's reason only, never another auditor's text; a finished audit with proven answers creates no `Audit_Result` and no `auto_fill` decision; the notice counts suggestions and mentions none filled in; an answer filled in earlier still shows as the AI's and can be kept or changed.
- [ ] Run: `npx vitest run tests/unit/features/evidence/applyAnswer.test.ts tests/unit/features/evidence/decisions.test.ts` in `backend`. They fail on the other auditor's row.
- [ ] Implement. New bar text: `The AI only suggests. Nothing is answered until you accept or override it.`
- [ ] Run the touched tests. Commit.

### Task 2: Migration 022

**Files:**
- Create: `backend/supabase/migrations/022_work_assignment.sql`, `backend/tests/unit/migrations/022_work_assignment.test.ts`

**Interfaces (produces):**
- `Audit_Project."workDivided" boolean not null default false`, `"workRevision" integer not null default 0`
- `Checklist_Resolution."lookAgain" boolean not null default false`
- `Item_Assignment("projectId","itemId","userId","assignedBy","assignedAt")`, primary key (`itemId`,`userId`), index (`projectId`,`userId`); deleting the item, project or user removes the row
- `Auditor_Submission("projectId","userId","submittedAt")`, primary key (`projectId`,`userId`)
- `save_work(p_project uuid, p_by uuid, p_revision int, p_assignments jsonb, p_off uuid[], p_on uuid[], p_reopen uuid[], p_look_again uuid[]) returns int` (the new revision). One transaction: locks the project row; raises `WORK_LOCKED` when pending or approved and `WORK_CHANGED` on another revision; refuses items of another project and people who are not its auditors; keeps `assignedAt` of unchanged rows.
- Row level security on, no policies, like the earlier tables.

- [ ] Failing tests in the style of `021_link_guideline.test.ts`: only additive statements, safe to run twice, RLS on both tables, the function's checks present.
- [ ] Write it, run the test, commit. The user runs it by hand.

### Task 3: The rules, as pure functions

**Files:**
- Create: `backend/src/features/assignments/{types,counting,plan,access}.ts`
- Test: `backend/tests/unit/features/assignments/{counting,plan,access}.test.ts`

**Interfaces (produces):**
```ts
interface Assignment { itemId: string; userId: string }
interface ProjectWork { divided: boolean; revision: number; assignments: readonly Assignment[]; submittedBy: readonly string[] }
interface WorkItem { itemId: string; guidelineId: string; category: string; on: boolean }
interface WorkChange { assignments: readonly Assignment[]; off: readonly string[]; on: readonly string[] }
interface ChangeEffects { stopCounting: Assignment[]; countAgain: Assignment[]; reopen: string[]; lookAgain: string[]; unassigned: string[] }

countedAnswers<R extends { itemId: string; userId: string; filledByAi: boolean }>(rows: readonly R[], work: ProjectWork): R[]
planAssignmentChange(now: { work: ProjectWork; items: readonly WorkItem[]; answers: readonly { itemId: string; userId: string; filledByAi: boolean }[] }, change: WorkChange): ChangeEffects
assigneesForNewItem(work: ProjectWork, sectionItems: readonly WorkItem[]): string[]
itemsFor(work: ProjectWork, userId: string): ReadonlySet<string> | null   // null: every item
hideOthersAnswers<R extends { itemId: string; userId: string; filledByAi: boolean }>(rows: readonly R[], viewer: { userId: string; isHead: boolean }, work: ProjectWork, submissionStatus: string): R[]
```
- `countedAnswers`: undivided gives every row back; divided gives only assigned pairs, without the AI's.
- `reopen`: submitted auditors left with an unanswered item that is on. `lookAgain`: items that got another auditor.
- `assigneesForNewItem`: those who hold every other item of the section that is on; none when the section has no other item on.

- [ ] Failing tests for each rule in the spec's table, then implement, run, commit.

### Task 4: Reading and saving the work

**Files:**
- Create: `backend/src/features/assignments/{repository,supabaseRepository,routes,index}.ts`, `backend/tests/helpers/memoryWork.ts`
- Modify: `backend/src/server.ts`, `backend/src/services/dbService.ts` (`addProjectChecklistItem`, `toggleProjectChecklistCategory`, `deleteChecklistItem`, `syncProjectGuidelines`, `removeProjectMember`, `syncProjectMembers`, `fetchProjectDetails`)
- Test: `backend/tests/unit/features/assignments/supabaseRepository.test.ts`, `backend/tests/integration/features/assignments/routes.test.ts`, `backend/tests/integration/core/members.test.ts`, `checklist.test.ts`

**Interfaces (produces):**
- `WorkRepository { load(projectId): Promise<ProjectWork | null>; items(projectId): Promise<WorkItem[]>; save(projectId, by, revision, change, effects): Promise<number>; submitPart(projectId, userId); reopenParts(projectId, userIds) }`. `load` gives null without migration 022.
- `GET /projects/:id/work`. Head auditor: `{ available: true, divided, revision, items: WorkItem[] (off ones too), assignments, submittedBy }`. Auditor: `{ available: true, divided, myItemCount, mySubmittedAt, sharedItemIds }`.
- `POST /projects/:id/work/preview` and `PUT /projects/:id/work`, body `{ revision, assignments, off, on }`. Preview answers `ChangeEffects`. Saving recomputes the effects on the server.
- Removing a member while pending or approved: 409 `This audit is waiting for review or approved, so its auditors can't be removed.` Removing one from a divided project also removes their assignments and submission.

- [ ] Failing tests: the routes for head, member, stranger and another head; the first save divides; stale revision 409; locked 409; an auditor who isn't on the project 400; a new item follows its section; toggling a section off and on keeps assignments; migration missing.
- [ ] Implement, run, commit.

### Task 5: Only your own items

**Files:**
- Modify: `dbService.ts` (`upsertAuditResult`, `saveAuditFindings`, `saveEvidenceImages`, `resolveDisagreement`), `mappingService.ts` (`acceptSuggestions`, `fillInSameRequirement`, `fillInAllSameRequirement`, `followLinkedAnswers`, `fetchProjectSuggestions`), `decisions.ts`, `views.ts`, `autoAuditStart.ts`, `runStart.ts`, `server.ts` (checklist, results, evidence, resolutions routes)
- Test: `dbService` answer tests, `mappingService` tests, `decisions.test.ts`, `backend/tests/integration/core/results.test.ts`, `backend/tests/integration/features/assignments/access.test.ts`

**Interfaces:**
- Produces: `assertMayAnswer(projectId, itemId, userId): Promise<void>` in `access.ts`; throws `NotAssignedError` (403, `This item is not assigned to you any more.`) or `PartSubmittedError` (409, `You have submitted your part. Ask the head auditor to send it back.`).
- `upsertAuditResult` sets `lookAgain` on an existing final answer when the result differs; `resolveDisagreement` clears it.
- Filtering happens in the routes with `itemsFor` and `hideOthersAnswers`. `fetchAuditResults` and `fetchProjectChecklistItems` stay unfiltered, because the AI checks use them.
- AI checks started by an auditor cover only their own items, and a request naming another item is refused. Decisions shown to an auditor are their own until approval.

- [ ] Failing tests for each, and that an undivided project answers exactly as before. Implement, run, commit.

### Task 6: Submitting, sending back, approving

**Files:**
- Create: `backend/src/features/assignments/submission.ts`
- Modify: `dbService.ts` (`submitForReview`, `reviewSubmission`), `server.ts` (submit, review), `routes.ts` (calls `moveToReviewWhenReady` after saving)
- Test: `backend/tests/unit/features/assignments/submission.test.ts`, `dbService.submission.test.ts`

**Interfaces (produces):**
- `submitPart(projectId, userId): Promise<{ movedToReview: boolean; waitingFor: string[]; unassigned: number }>`
- `moveToReviewWhenReady(projectId): Promise<boolean>`: one conditional update on `submissionStatus in ('not_submitted','rejected')`
- `POST /projects/:id/review` takes an optional `sendBackTo: string[]`; every auditor with a part when left out. Undivided projects ignore it.
- Approving a divided project is refused while an item is unanswered, disputed, flagged or marked to look at again.

- [ ] Failing tests: missing answer, flagged answer accepted, disagreement accepted, old AI answer not accepted, no items 409, not last, last, last with unassigned items, then assigned or switched off, double submit, both last at once, send back one and all, approve refusals. Implement, run, commit.

### Task 7: Scores count the right answers

**Files:**
- Modify: `dbService.ts` (`fetchProjectComplianceSummary`, `fetchComplianceScores`, `computeInterRaterReliability`, `fetchAuditReports`), `server.ts` (their routes)
- Create: `backend/src/features/assignments/auditorResults.ts`
- Test: `dbService.scores.test.ts`, `backend/tests/unit/features/assignments/auditorResults.test.ts`

**Interfaces (produces):**
- The three score functions take an optional `viewer: { userId: string; isHead: boolean }`. An auditor in a divided, unapproved project gets their own part, and agreement `{ kappa: null, sharedItems: 0, raterCount: 1, byGuideline: {} }`.
- `auditorSummaries(input): AuditorSummary[]`, `AuditorSummary = { userId, name, onProject: boolean, assigned, done, compliant, partially, nonCompliant, notApplicable, flagged, score: number | null, kappa: number | null, sharedItems, status: 'not_started' | 'in_progress' | 'submitted' }`
- `GET /projects/:id/auditor-results` (owner): `{ auditors: AuditorSummary[], filledByAi: number }`

- [ ] Failing tests: the spec's example gives 70 for Ali (3 compliant, 1 partly, 1 non-compliant, 1 not applicable) and 50 for Mei; an answer that stopped counting changes no score; a final answer marked "look again" is not used; an undivided project's numbers are unchanged. Implement, run, commit.

### Task 8: The Assign work tab

**Files:**
- Create: `frontend/src/features/assignments/{api,types,sectionTicks,useAssignments}.ts`, `components/{AssignWorkTab,GuidelineBlock,SectionRow,ItemRow,AuditorTicks,SaveChangesDialog}.tsx`
- Modify: `AuditPage.tsx`
- Test: `frontend/tests/unit/features/assignments/{sectionTicks,useAssignments}.test.ts`, `components/AssignWorkTab.test.tsx`

**Interfaces (produces):** `tickOf(itemIds, holds): 'all' | 'some' | 'none'`, `setSection(draft, items, userId, checked)`, `setItemOn(draft, itemId, on)`; each returns a new draft. `useAssignments(projectId)` gives `{ work, draft, isDirty, preview, save, reload, error }`.

- [ ] Failing tests: grouping, mixed ticks, ticking a section skips items that are off, "Nobody assigned", dialog effects, no dialog when nothing is lost, stale save keeps the draft, no auditors, locked project is read-only, hidden when unavailable. Implement, run, commit.

### Task 9: The auditor's page, waiting and sending back

**Files:**
- Create: `frontend/src/features/assignments/components/{PartStatus,WaitingFor,SendBackChoice}.tsx`
- Modify: `AuditPage.tsx`, `useStore.ts`, `useProjectData.ts`, `db.ts`, `types/index.ts`, `ReportsPage.tsx`, `DashboardPage.tsx`, `ProjectsPage.tsx`
- Test: `AuditPage.parts.test.tsx` (new), `useStore.actions.test.ts`, `ReportsPage.test.tsx`

- [ ] Failing tests: own submit dialog and lock, "Also done by another auditor" without their answer, refusal keeps typed text, nothing assigned, waiting line, choosing whose part goes back, "Look again", "Your part" label on scores. Implement, run, commit.

### Task 10: The Results tab

**Files:**
- Create: `frontend/src/features/auditorResults/{api,types,useAuditorResults}.ts`, `components/{ResultsTab,AuditorTable,AuditorDetail,AnswerCard,ResultFilters}.tsx`
- Modify: `AuditPage.tsx` (tab; name on a single answer; name on evidence pictures)
- Test: `frontend/tests/unit/features/auditorResults/components/ResultsTab.test.tsx`, `AuditPage.wiring.test.tsx`

Detail uses the results, evidence and final answers the page already loads. Evidence is fetched for the open section only.

- [ ] Failing tests: table numbers, n/a values, opening an auditor, filters, shared item, no findings, removed auditor, old AI answers line, head auditors only. Implement, run, commit.

### Task 11: The whole flow

- [ ] `frontend/tests/e2e/assignWork.spec.ts` on stubs, at 390, 768 and 1280 px.
- [ ] Browser check on this computer against a database with migration 022, with fresh accounts, project and answers, deleted afterwards.
- [ ] Code review, security review of the new routes, completion report. Full suites once before the pull request, in parallel parts.
