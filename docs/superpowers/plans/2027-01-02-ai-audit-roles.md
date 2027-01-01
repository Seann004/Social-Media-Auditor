# AI audit roles Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Only the head auditor changes the AI set-up, and only an auditor runs AI checks, on the server and on the screen.

**Architecture:** The project gate gets an optional refusal sentence, and each evidence route names one of three shared role lists. On the screen, `EvidencePanel` turns the role into a mode, and the App and Code sections render either the set-up form or a read-only set-up with the picker.

**Tech Stack:** Express 4, TypeScript, Zod, Vitest, Supertest; React 18, Tailwind 3, Testing Library, Playwright.

**Spec:** `docs/superpowers/specs/2027-01-02-ai-audit-roles-design.md`

## Global Constraints

- `ONLY_HEAD_SETS_UP = 'Only the head auditor of this project can change the AI set-up.'`
- `ONLY_AUDITOR_RUNS = 'Only an auditor on this project can run AI checks.'`
- Someone without access to the project still gets `'You do not have access to this project.'`
- Existing design tokens and classes only (DESIGN.md). One light theme.
- No real AI calls and no real database in any test. No push without the user's yes.
- During the work run only the named test files.

## Review Focus

1. Accounts shared from another project: the auditor is told to ask the head auditor, not sent to a project they can't open (Task 5).
2. The head auditor's drawer must not ask for the offer, item kinds or item places: the server refuses the first two, and a 403 would block the bar (Task 4).
3. A bot check while only the head auditor watches: no clicks sent, and the text says who can clear it (Task 4).
4. A locked audit: the head auditor can still connect accounts, because other projects may share them (Task 4).
5. A project without an auditor: the head auditor is told to add one (Task 4).

---

### Task 1: The gate and the run/set-up routes

**Files:**
- Modify: `backend/src/features/evidence/{routeSupport,routes,appRoutes,appConnectRoutes,repoRoutes,autoAuditRoutes,itemKindRoutes}.ts`
- Create: `backend/tests/integration/features/evidence/roles.test.ts`
- Test (change to the new rule): `backend/tests/integration/features/evidence/{routes,routes.runs,appRoutes,appRoutes.connection,appRoutes.sharedSetup,appRoutes.live,appRoutes.signIn,appRoutes.signInWindow,appRoutes.untouched,repoRoutes,autoAuditRoutes,itemKindRoutes,index}.test.ts`

**Interfaces (produces, in `routeSupport.ts`):**
- `SET_UP: readonly ProjectAccess[]` = `['head_auditor']`, `RUN` = `['auditor']`, `VIEW` = both
- `ONLY_HEAD_SETS_UP: string`, `ONLY_AUDITOR_RUNS: string`
- `authorise(res, projectId, allowed, refusal?: string): Promise<boolean>`
- `onProject(allowed, refusal?: string): RequestHandler`
- `refusal` is sent only when the caller has access in another role; no access keeps the old sentence.

| Gate | Routes |
|---|---|
| `SET_UP` | PUT app-source; POST/PATCH/DELETE test-accounts; POST check; every sign-in and sign-in-window route; PUT repo-source |
| `RUN` | POST evidence-sources, evidence-runs, reassess, app-runs, repo-runs, audits, item-kinds; POST live click/keys/drag; GET audit-offer |
| `VIEW` | every other GET; POST audits/:runId/stop |
| unchanged | PUT evidence-permission (head auditor), POST suggestions/:id/decision (auditor) |

- [ ] **Step 1: Write `roles.test.ts`**, one `it.each` over that table. Per route and user: the allowed role gets neither 401 nor 403; the project's other role gets 403 with the matching sentence; `headP2`, `admin` and `stranger` get 403 `'You do not have access to this project.'`; no session gets 401. A refused start leaves no run in the repository; a refused account write leaves the accounts unchanged.
- [ ] **Step 2:** `cd backend && npx vitest run tests/integration/features/evidence/roles.test.ts`. Expected: FAIL, other role answered 2xx.
- [ ] **Step 3:** Implement the gate, replace each file's `BOTH`/`HEAD_ONLY`/`AUDITOR_ONLY` with the shared lists.
- [ ] **Step 4:** Run `tests/integration/features/evidence`. Swap the actor in tests that set up as an auditor or run as a head auditor; change no other assertion. Expected: PASS.
- [ ] **Step 5:** Commit `feat: only head auditors set up AI checks and only auditors run them`.

### Task 2: Sentences that tell the auditor whom to ask

**Files:** Modify `appConnection.ts`, `autoAuditStart.ts` (backend evidence folder). Test: `backend/tests/unit/features/evidence/{appSharedSetup,appRunStart,autoAuditStart}.test.ts`, `backend/tests/integration/features/evidence/{autoAuditRoutes,appRoutes.connection,appRoutes.sharedSetup}.test.ts`

**Exact copy:**
- `ALL_NEED_RECONNECTING` = `'Every test account needs reconnecting. The head auditor can reconnect one, and an auditor can then start the check again.'`
- `ALL_NEED_RECONNECTING_ELSEWHERE` = `'Every test account needs reconnecting. The head auditor can reconnect one in the project they belong to, and an auditor can then start the check again.'`
- `CONNECT_FIRST` = `'Ask the head auditor to connect a test account first.'`
- `NEVER_CONNECTED` in `appConnectRoutes.ts` stays: only head auditors get it.

- [ ] **Step 1:** Change the expected sentences in those tests. Run them. Expected: FAIL on the old copy.
- [ ] **Step 2:** Change the constants. Run again. Expected: PASS.
- [ ] **Step 3:** Commit `feat: tell auditors to ask the head auditor for accounts`.

### Task 3: Remove the audit at project creation

**Files:**
- Delete: `frontend/src/features/evidence/components/{AutoAuditTick,AuditNotStarted}.tsx`, `frontend/tests/unit/features/projects/pages/CreateProjectPage.autoAudit.test.tsx`
- Modify: `CreateProjectPage.tsx`, `AuditPage.tsx`, frontend evidence `api.ts` (`getNewProjectOffer`), `useWholeAudit.ts` (`useNewProjectOffer`); backend `autoAuditRoutes.ts` (GET `/evidence/audit-offer`), `autoAuditStart.ts` (`offerForNewProject`), `appSharedSetup.ts` (`connectedProjectOf`), `index.ts` (`EVIDENCE_PATHS`)
- Test: `CreateProjectPage.test.tsx`, `AuditPage.wiring.test.tsx`, `api.test.ts`, `autoAuditRoutes.test.ts`, `index.test.ts`, `projectManage.spec.ts`

- [ ] **Step 1:** In `CreateProjectPage.test.tsx` add `it('offers no automatic AI audit and starts none')`: no checkbox named `'Audit it automatically'`; after creating, no request to a path containing `audit`. In `autoAuditRoutes.test.ts` add: GET `/api/evidence/audit-offer` answers 404. Run both. Expected: FAIL.
- [ ] **Step 2:** Remove the code. If `AuditOffer.from` has no reader left, remove it in both halves.
- [ ] **Step 3:** Run the named unit and integration tests and `npx tsc --noEmit` in both halves. Expected: PASS, and `git grep -nE "AutoAuditTick|AuditNotStarted|NewProjectOffer|offerForNewProject|connectedProjectOf"` finds nothing outside `docs/`.
- [ ] **Step 4:** Commit `feat: no AI audit at project creation`.

### Task 4: The head auditor's drawer

**Files:**
- Create: `frontend/src/features/evidence/components/SetupOnlyNote.tsx`, `frontend/tests/unit/features/evidence/components/EvidencePanel.roles.test.tsx`
- Modify: `EvidencePanel.tsx`, `EvidenceBar.tsx`, `EvidenceDrawer.tsx` (title), `AppRunSection.tsx`, `RepoRunSection.tsx`, `RunResults.tsx`, `LiveRunView.tsx`, `WholeAudit.tsx` (export `ScreensLine`), `AuditPage.tsx`

**Interfaces (produces):**
- `type PanelMode = 'setup' | 'run'` in `types.ts`; head auditor is `'setup'`, auditor is `'run'`
- `EvidencePanel` gets `hasAuditor: boolean`; `AuditPage` passes `project.auditorIds.some((id) => users.find((u) => u.id === id)?.role === 'auditor')`
- `EvidenceBar`, `AppRunSection`, `RepoRunSection`, `RunResults`, `LiveRunView` get `mode: PanelMode`
- `SetupOnlyNote({ ready, hasAuditor }: { ready: boolean; hasAuditor: boolean })`, nothing while `ready` is false
- `AppRunSection` and `RepoRunSection` branch to inner components, so `useWholeAudit`, `useItemPlaces` and `useItemRun` are never called in `'setup'` mode; `useItemKinds(projectId, open && mode === 'run')`

**Exact copy:** bar name `AI set-up`, button `Open AI set-up`; ready `Ready. An auditor on this project can run the check.`; no auditor `Add an auditor to this project. Only an auditor can run the check.`; bot check `Waiting for the auditor` and `An auditor on this project can clear this. SafetyAudit never solves it itself.`

- [ ] **Step 1:** Write `EvidencePanel.roles.test.tsx` for the head auditor: the cases in Review Focus 2 to 5, no picker, no Run, no Re-assess, set-up form present, last result and its proof count present, `ScreensLine` shown while screens are saved, Stop present during a whole-checklist audit.
- [ ] **Step 2:** `cd frontend && npx vitest run tests/unit/features/evidence/components/EvidencePanel.roles.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement. Run that file with `EvidenceBar`, `LiveRunView`, `AppPanel*`, `RepoPanel`, `EvidencePanel*`, `PublicPagesHidden`, `AuditPage.*`. Expected: PASS once tests that run as a head auditor use an auditor.
- [ ] **Step 4:** Commit `feat: head auditors get an AI set-up drawer`.

### Task 5: The auditor's drawer

**Files:**
- Create: `frontend/src/features/evidence/components/SetupView.tsx`
- Modify: `AppSetup.tsx`, `AppRunSection.tsx`, `RepoRunSection.tsx`, `DrawerStep.tsx`, `SharedSetupNote.tsx`, `appState.ts`
- Test: `EvidencePanel.roles.test.tsx`, `AppSetup.shared.test.tsx`, `DrawerSteps.test.tsx`, `appState.test.ts`, `RepoPanel.test.tsx`, `AppPanel*.test.tsx`

**Interfaces (produces):**
- `SetupView({ setup }: { setup: AppSetupResponse })`: address and `AccountRow` list without actions; also used by `SharedSetup` in `AppSetup`
- `SetupStep` gets `canEdit?: boolean` (default true); false shows the children and no Edit button
- `SharedSetupNote` gets `canChange: boolean`; false reads `This project uses the test accounts of another project. Only the head auditor can connect or change them.`

**Exact copy for blockers:** `Ask the head auditor to save the app address.`, `Ask the head auditor to add a test account.`, `Ask the head auditor to reconnect a test account.`, `Ask the head auditor to save the repository address.` Their order is unchanged.

- [ ] **Step 1:** Add the auditor cases: no form fields and no Add, Edit, Remove, Connect, Check again or Reconnect; accounts and connection shown; each blocker sentence; shared accounts (Review Focus 1); picker and Run work as before. Run. Expected: FAIL.
- [ ] **Step 2:** Implement. Run the named tests. Expected: PASS.
- [ ] **Step 3:** Commit `feat: auditors see the AI set-up without changing it`.

### Task 6: End-to-end, docs and full check

**Files:** `frontend/tests/e2e/{appEvidence,repoEvidence,evidence,auditWorkflow,projectManage}.spec.ts`, `stubApi.ts`, `appSetupStub.ts`; `README.md` where it describes who does what.

- [ ] **Step 1:** Make the stub refuse the wrong role like the server, then fix the specs' actors. Add `aiRoles.spec.ts`: head auditor sets up, auditor runs, at 375, 768 and 1280 px with no sideways scroll.
- [ ] **Step 2:** Run those specs. Expected: PASS.
- [ ] **Step 3:** Code review, security check, browser check in both roles against a local server with fake data and the fake AI.
- [ ] **Step 4:** Once, before a pull request: full backend and frontend suites and both builds.
- [ ] **Step 5:** Commit `test: cover the AI set-up and run roles end to end`.
