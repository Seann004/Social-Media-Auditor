# App check: answers from what the app shows — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Raise the app check's real accuracy by (A) letting the judge credit a control it saw, (C) giving it an untouched teen account of known age whose defaults it can trust, and (B) letting it open a report flow on test-account content up to, never past, the final send.

**Architecture:** A and C4 change only the judge prompt (`assess.ts`) and what the runner passes to it. C adds one boolean to test accounts (DB column → repository → route → safety rule → frontend). B adds a narrow exception to the destructive-word refusal in `appSafety.ts`, a report-flow state on `SafetyContext`, and a loud stop in `appCheck.ts` if a report looks filed.

**Tech Stack:** TypeScript, Express, Zod, Supabase (Postgres), Vitest, React (frontend form).

**Spec:** `docs/superpowers/specs/2026-12-11-app-check-real-evidence-design.md`

## Global Constraints

- No paid Claude call without the user's yes in chat. The only planned paid calls: the re-judge of run fbcd965c after Task 1 (≈20k tokens) and one held-back scoring run at the end.
- Tests use fake apps and fake data only (`appRunWorld`, `appSafetyTestKit`); no real database rows, no TikTok.
- The final send of a report — any control named Submit, Send, Report, Confirm or Done inside a report flow — is always refused.
- Report flows only on content of another test account (never anyone else's, never the account in use).
- A seen control never proves a default: rule 6 is unchanged in meaning.
- The frontend checkbox (Task 6) needs `frontend-design` and the user's confirmation as choices before any edit; dark mode and responsive.
- Commit each task by explicit path, `type: description`, no attribution; never push.

## Review Focus

1. A report button on a stranger's video (not a test account) → refused exactly as today. Test in Task 7.
2. An app that files a report on the first click (no dialog) → the run stops at once and says so loudly; no further steps. Test in Task 8.
3. An account marked untouched with age left empty → the judge is told "age not given" and must not treat it as 13–15. Test in Task 5.
4. Marking an account untouched after SafetyAudit changed and restored one of its settings → refused with a clear message. Test in Task 3.
5. An untouched account typing in a search box → refused (the spec refuses all typing); the reason tells the AI to switch account or use links. Test in Task 4.

---

### Task 1: A — judge rule 9 (a shown control counts)

**Files:**
- Modify: `backend/src/features/evidence/assess.ts` (`APP_SYSTEM_PROMPT`, `APP_PROMPT_VERSION`)
- Test: `backend/tests/unit/features/evidence/assess.app.test.ts` (create if absent; else the existing app-prompt test file found by `grep -rl APP_SYSTEM_PROMPT backend/tests`)

**Interfaces:**
- Produces: `APP_PROMPT_VERSION = 'app-evidence-v3'`.

- [ ] **Step 1: Write the failing tests**
  - `it('rule 9 lets a step page that names the control answer yes for can-users items')`: `expect(APP_SYSTEM_PROMPT).toMatch(/9\. .*shows the control by name/)` and it mentions "step page" and "not a help page".
  - `it('rule 9 keeps partially for multi-part items with an unseen part')`: prompt contains "partially" within rule 9 and "part".
  - `it('rule 9 says a seen control never proves a default')`.
  - `it('bumps the prompt version')`: `expect(APP_PROMPT_VERSION).toBe('app-evidence-v3')`.
- [ ] **Step 2: Run** `cd backend && npx vitest run <that file>` — FAIL (no rule 9).
- [ ] **Step 3: Add rule 9** after rule 8, exact copy:
  `9. When an item asks whether something exists or can be used ("users can report…", "there is a…", "parents can link…"), a step page (not a help page) that shows the control by name is enough for "yes"; quote the control's name. Use "partially" only when the item has several parts and a part was not shown. A control that was seen never proves what is on by default: rule 6 still decides defaults.`
  Bump `APP_PROMPT_VERSION` to `'app-evidence-v3'`.
- [ ] **Step 4: Run** the file, then `npx vitest run tests/unit/features/evidence` — PASS (fix any test that pins the old version string).
- [ ] **Step 5: Commit** `feat: let the judge answer yes when a step page shows the control by name`.
- [ ] **Step 6 (paid, ask first):** ask the user to approve re-judging run fbcd965c (`npx tsx scripts/reassessApp.ts --run fbcd965c-55f7-4f51-8385-472231d20e18`, ≈20k tokens, tune items only). Report before/after per item.

### Task 2: C1 — store "untouched" on test accounts

**Files:**
- Create: `backend/supabase/migrations/010_test_account_untouched.sql`
- Modify: `backend/src/features/evidence/types.ts` (`TestAccount`, `TestAccountPatch`, new-account input), `supabaseAppRepository.ts` (row mapping), `appTypes.ts` (`AgentAccount`), `appRunner.ts` (`agentAccountOf`), `appRoutes.ts` (`accountFields`, `toTestAccountView`), in-memory repo used by tests (find with `grep -rl "addTestAccount" backend/tests/fixtures`)
- Test: `backend/tests/unit/features/evidence/appRoutes.accounts.test.ts` (the existing test-account route test file; find with `grep -rl "test-accounts" backend/tests`)

**Interfaces:**
- Produces: `TestAccount.untouched: boolean`, `AgentAccount.untouched: boolean`, body field `untouched?: boolean` (default false) on create and patch, view field `untouched`.

- [ ] **Step 1: Failing tests:** `it('creates an account as not untouched by default')` → view `untouched === false`; `it('creates an account marked untouched when asked')` → `true`; `it('rejects a non-boolean untouched')` → 400.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3:** Migration: `alter table "Evidence_Test_Account" add column "untouched" boolean not null default false;` (match the quoting style of `002_app_evidence.sql`). Add `untouched: z.boolean()` to `accountFields` with `.optional()` on create (default false) and patch. Map through repository, view, and `agentAccountOf`.
- [ ] **Step 4: Run** the route tests and `npx tsc -p backend` — PASS / clean.
- [ ] **Step 5: Apply the migration** to the dev Supabase the project already uses (same way 009 was applied; check `backend/package.json` scripts) — ask the user first if it needs their dashboard.
- [ ] **Step 6: Commit** `feat: let a test account be marked untouched`.

### Task 3: C3 — refuse "untouched" when SafetyAudit has changed the account

**Files:**
- Modify: `backend/src/features/evidence/appRepository.ts` (new method), `supabaseAppRepository.ts`, the in-memory test repo, `appRoutes.ts` (create is always allowed; patch checks)
- Test: same route test file as Task 2

**Interfaces:**
- Produces: `AppRepository.hasChangesForAccount(accountId: string): Promise<boolean>` (any `Evidence_App_Change` row with that `accountId`, restored or not — use the real change table name from `supabaseAppRepository.ts`).
- Produces message const `TOUCHED_ACCOUNT = "SafetyAudit has changed this account's settings before (even if it put them back), so it can't be marked untouched. Add a new account instead."`

- [ ] **Step 1: Failing tests:** `it('refuses to mark untouched an account with a recorded change, even a restored one')` → 409 with `TOUCHED_ACCOUNT`; `it('marks untouched an account with no recorded change')` → 200; `it('unmarking untouched is always allowed')` → 200.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3:** In the patch route, when `fields.untouched === true && !current.untouched`, call `hasChangesForAccount`; fail 409.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat: refuse to mark a test account untouched after SafetyAudit changed it`.

### Task 4: C2 — the check never changes an untouched account

**Files:**
- Modify: `backend/src/features/evidence/appSafety.ts` (`SafetyRule` adds `'untouched'`, new `checkUntouched` first in `checks`), move `SAVE_CONTROL` from `appCheck.ts` to `appSafetyWords.ts` and import it in both
- Modify: `backend/src/features/evidence/appSafetyTestKit.ts` (an untouched account fixture)
- Test: `backend/tests/security/features/evidence/appSafety.untouched.test.ts` (create)

**Interfaces:**
- Produces: `UNTOUCHED_REASON = 'This account is kept untouched so its settings show the app's defaults; nothing on it may be changed. Look, open links, or switch to another account.'`

- [ ] **Step 1: Failing tests** (current account untouched): `toggle` refused with rule `untouched`; `select` refused; `type` into a search box refused; `click` on a button named "Save" refused; `click` on a plain link allowed; `open_link` allowed; `switch_account` allowed. Same `toggle` on a not-untouched account → not refused by this rule.
- [ ] **Step 2: Run** `npx vitest run tests/security/features/evidence/appSafety.untouched.test.ts` — FAIL.
- [ ] **Step 3: Implement** `checkUntouched(action, element, ctx): SafetyVerdict`: allowed unless `ctx.currentAccount?.untouched` and (`toggle|select|type`, or `click` on an element whose name matches `SAVE_CONTROL`).
- [ ] **Step 4: Run** that file and `npx vitest run tests/security` — PASS.
- [ ] **Step 5: Commit** `feat: never change settings on an untouched test account`.

### Task 5: C4 — the judge is told each account's age and untouched status

**Files:**
- Modify: `backend/src/features/evidence/assess.ts` (`AssessInput.accounts?`, `buildPrompt`, rule 6 wording, version), `appJudge.ts` (`JudgeInput.accounts`, pass through), `appRunner.ts` (both `judgeItem` calls pass `setup.agents`)
- Test: the Task 1 test file plus `backend/tests/unit/features/evidence/appJudge.test.ts`

**Interfaces:**
- Consumes: `AgentAccount.untouched` (Task 2).
- Produces: `interface JudgeAccount { label: string; ageGroup: AgeGroup; age: number | null; untouched: boolean }`; `AssessInput.accounts?: JudgeAccount[]`; `APP_PROMPT_VERSION = 'app-evidence-v4'`.

- [ ] **Step 1: Failing tests:**
  - `buildPrompt` with accounts lists `Teen 15: under 18, age 15, untouched since added to SafetyAudit`.
  - An account with `age: null` reads `age not given` (Review Focus 3); not untouched reads `settings may have been changed`.
  - No accounts → no "Test accounts:" block (help-page-only runs unchanged).
  - Rule 6 says a step page of an untouched account of the right age shows a default.
  - `judgeItem` passes the run's accounts (assert on the fake AI's received prompt).
  - Version `'app-evidence-v4'`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement**; the block goes in the user message before the passages, header `Test accounts:`.
- [ ] **Step 4: Run** `npx vitest run tests/unit/features/evidence` — PASS.
- [ ] **Step 5: Commit** `feat: tell the judge each test account's age and whether it is untouched`.

### Task 6: C5 — "untouched" checkbox on the test-account form

**Gate:** run `frontend-design`; ask the user (choices) to confirm: page = project app settings → test-account drawer (`TestAccountForm.tsx`, `AccountRow.tsx`), the existing drawer styling, what changes (one checkbox under Age with a one-line hint; an "Untouched" tag on the account row; the 409 message shown in the form's error line).

**Files:**
- Modify: `frontend/src/features/evidence/types.ts`, `components/TestAccountForm.tsx`, `components/AccountRow.tsx`
- Test: `frontend/src/features/evidence/components/__tests__/TestAccountForm.test.tsx` (existing pattern; create if absent)

- [ ] **Step 1: Failing tests:** checkbox off by default; ticking it sends `untouched: true`; editing an untouched account shows it ticked; a 409 shows `TOUCHED_ACCOUNT` text in the error line.
- [ ] **Step 2: Run** `cd frontend && npx vitest run <file>` — FAIL.
- [ ] **Step 3: Implement** with existing tokens and `FIELD`/`LABEL` classes only.
- [ ] **Step 4: Run** tests and `npx tsc -p .` — PASS.
- [ ] **Step 5: Commit** `feat: mark a test account untouched from its form`.

### Task 7: B1 — open a report flow on another test account's content, never send

**Files:**
- Modify: `backend/src/features/evidence/appSafetyWords.ts` (`REPORT_OPEN = /^report\b/i`, `REPORT_FINAL = /^(submit|send|report|confirm|done)\b/i`), `appSafety.ts` (`SafetyContext.reportFlow: { targetLabel: string } | null`; exception in `labelRefusal`), `appCheck.ts` (set `reportFlow` after an allowed report-open click; clear it on `back`, on switch_account and when no dialog/menu is shown)
- Test: `backend/tests/security/features/evidence/appSafety.report.test.ts` (create)

**Interfaces:**
- Produces: `REPORT_FINAL_REASON = 'This would send the report. SafetyAudit stops before the final button; close the dialog with Cancel or Close.'`

- [ ] **Step 1: Failing tests:**
  - Click "Report" with `target` = another test account on its profile/video page → allowed.
  - Click "Report" with no target, or on a stranger's content (Review Focus 1), or on the account in use → refused as today.
  - Inside a report flow: clicking a reason ("Harassment"), "Next" or "Cancel" → allowed.
  - Inside a report flow: "Submit", "Send", "Report", "Confirm", "Done" → refused with `REPORT_FINAL_REASON`, every time.
  - Outside a report flow, "Submit" keeps today's verdict.
  - Other destructive words ("Delete", "Block a stranger") are unchanged.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** The exception applies only when the label matches `REPORT_OPEN`, does not match any other destructive word, and `checkTarget(action.target, element, view, ctx)` is OK. While `reportFlow` is set, `REPORT_FINAL` names are refused before any other rule.
- [ ] **Step 4: Run** `npx vitest run tests/security` — PASS (no existing report refusal test should change except ones on test-account targets; list any that do in the commit body).
- [ ] **Step 5: Commit** `feat: open a report flow on another test account's content, stopping before send`.

### Task 8: B2 — stop loudly if a report looks filed; label the steps

**Files:**
- Modify: `backend/src/features/evidence/appCheck.ts` (after each action in a report flow, check the new view; `CheckOutcome.stop` adds `'report_filed'`), the step line builder (append ` — opened the report options (not sent)` to steps taken while `reportFlow` is set), `appRunner.ts` (a `report_filed` stop ends the run, records the reason, marks the run for attention)
- Modify: `backend/tests/fixtures/appRunWorld.ts` (a fake app with a two-step report dialog, and one that files on the first click)
- Test: `backend/tests/unit/features/evidence/appRunner.report.test.ts` (create)

**Interfaces:**
- Produces: `REPORT_FILED = /thanks for (reporting|letting us know)|report (submitted|sent|received)|we received your report/i`; stop reason text `'The app looks like it filed a report after one click. SafetyAudit stopped the run; check the test account.'`

- [ ] **Step 1: Failing tests:**
  - Two-step dialog app: the check opens Report on Teen B's video, picks a reason, is refused at Submit, closes; steps carry the "(not sent)" note; the fake app's report count stays 0.
  - One-click app (Review Focus 2): the run stops with `report_filed`, no further step is taken, the run's stop reason is the text above.
  - The judge receives the noted steps as evidence (judge call's passages include the note).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run tests/unit/features/evidence tests/security` — PASS; then the full backend suite and `npx tsc -p backend`.
- [ ] **Step 5: Commit** `feat: stop the run loudly if a report looks filed, and label report steps`.

### After the tasks

- Code review of the whole diff (`code-review`), verification with a browser check (the account form in the running app; a free fake-app run), completion report.
- User setup before the paid run: create a 13–15 TikTok account and add it marked untouched; post one video and one comment from a second test account; give the Australia project an app source and test accounts.
- Then ask for the one paid held-back scoring run (`scoreTikTok.ts --answers scripts/tiktokKnownAnswers.australia.json`, default held, ≤306,500 tokens).
