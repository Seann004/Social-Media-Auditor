# Settings Tabs, No-Change Clicks and Sweep-Based "Yes" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Let the app check finish a one-page settings area whose sections are tabs (TikTok's /setting), and stop the AI repeating a click that showed nothing new. The judge may then answer "yes, off by default for this age" from a full sweep of an untouched account.

**Architecture:**
- Tabs on a settings page become sweep entries next to settings links, keyed `accountKey(path + '#' + tab name)`. openSettingsByItself clicks them, opening their page first when needed.
- A click whose step detail is exactly "page unchanged" is kept as a no-change click. The same click (same account, page address, role and name) is refused later.
- Judge rule 11 lets a search-based "yes" stand under rule 8's conditions. honestNotFound and the second check's notFound wording accept it.

**Spec:** C:\Users\den51\.claude\plans\jiggly-strolling-popcorn-of-666f866c-0539-44ef-a8ea-3aaa9fce3e98.md (approved).

## Global Constraints

- Tab clicks go through `act` (safety rules, recorded steps); the sweep's skip rules (SWEEP_SKIP, DESTRUCTIVE_ACTION) apply to tab names.
- Roles never refused as no-change clicks: switch, checkbox, radio, textbox, combobox, searchbox, slider, spinbutton, option.
- A search-based "yes" has confidence at most "medium", like rule 8's "no".
- APP_PROMPT_VERSION becomes 'app-evidence-v7'.

## Review Focus

- A settings page whose tab is already selected when opened: that tab counts as seen.
- A tab that disappears before SafetyAudit clicks it: it stays unopened, so no full-sweep line is recorded.
- The no-change guard must not refuse SafetyAudit's own sweep clicks on a tab the AI clicked (that tab is already seen).
- A search-based "yes" without a sweep line, or from a stopped check: withdrawn, as for "no".
- Link-based settings (existing tests) must be unchanged.

---

### Task 1: Settings tabs in the sweep

**Files:**
- Modify: `backend/src/features/evidence/appSafetyNav.ts` (SETTINGS_SEGMENT adds `setting`; new `export function isSettingsPage(view: AppView): boolean`)
- Modify: `backend/src/features/evidence/appCheck.ts` (noteSettingsLinks, openSettingsByItself, act marks a done tab click as seen)
- Modify: `backend/tests/fixtures/socialApp.ts` (`GET /setting`: tablist with tabs Account, Privacy, Safety, Log out; every section on one page; a tab click sets aria-selected and scrolls; no links to other settings pages)
- Test: `backend/tests/unit/features/evidence/appCheck.settingsTabs.test.ts`

- [ ] `opens the unopened tabs of a one-page settings area by itself, and records the full sweep naming them`: script signIn, openPath('/setting'), FINISH, FINISH with autoOpenSettings. Expect lines `clicked tab "Privacy"` and `clicked tab "Safety"`, one isFullSweep step whose line names Account, Privacy and Safety, and the "Log out" tab skipped and never clicked.
- [ ] `does not click again a tab the AI already clicked`: the AI clicks Privacy; there is exactly one `clicked tab "Privacy"` line.
- [ ] `opens the tabs when the AI runs out of steps`: maxSteps small; the tabs are opened and the sweep is recorded.
- [ ] `/setting counts as the settings area`: isSettingsPage is true for /setting, false for /settlement.

### Task 2: No-change clicks are not repeated

**Files:**
- Modify: `backend/src/features/evidence/appRepeat.ts` (`export const nothingNewRefusal = (step: number) => string`; `export function isStatefulRole(role: string): boolean`)
- Modify: `backend/src/features/evidence/appCheck.ts` (keep no-change clicks; refuse a repeat in act)
- Test: `backend/tests/unit/features/evidence/appCheck.repeat.test.ts`

- [ ] `refuses a click that showed nothing new when it is asked again later on the same page, naming its step`: on /setting, click Privacy, click Account, then Privacy again. The third is refused with "Clicked at step N already, and nothing new appeared".
- [ ] `never refuses a switch clicked again`.
- [ ] `does not refuse the same click on another page`.

### Task 3: Sweep-based "yes" for "off or not offered by default"

**Files:**
- Modify: `backend/src/features/evidence/assess.ts` (rule 11), `config.ts` (v7)
- Modify: `backend/src/features/evidence/appJudge.ts` (honestNotFound accepts "yes")
- Modify: `backend/src/features/evidence/claimCheck.ts` (notFound sentence)
- Test: `assess.rule11.test.ts` (new); `appJudge.test.ts`; `claimCheck.test.ts`; version pins in the rule 9/10/accounts tests

- [ ] Rule 11 text present: "yes", notFoundAfterSearch true, untouched account of that age group, "Every settings section found was opened.", at most "medium".
- [ ] A search-based "yes" with a sweep line is kept, confidence capped at medium.
- [ ] A search-based "yes" without a sweep line, or from a stopped check, is withdrawn.
- [ ] The second check's notFound wording covers a "yes" for an item about something being off or not offered.
- [ ] Full suite, tsc, review, commit.
