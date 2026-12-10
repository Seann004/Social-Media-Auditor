# App check: answers from what the app shows — design

Date: 2026-12-11. Status: draft for approval.

## Intent and why

The paid TikTok scoring run got 1 of 6 right. Two of the lost points are already fixed (unread help pages, run budget). The rest came from the check not getting far enough into the app, or the judge not crediting what it saw:

- The judge said "partially" when the check saw a feature, such as a Report option or a Family Pairing tab, but couldn't go further.
- SafetyAudit's safety rules refuse every "Report" click, so the check never sees the report options for a video or a comment.
- "By default" items (under-16 private by default, DMs off) can't be proven on the one test account, an existing account of unknown exact age.

The goal is to raise the score by making the check right more often: answers that rest on what the app shows. The scoring is not made more lenient. The score that counts is on held-back items (see 2026-12-11 sampling).

## Goals

- **A.** For items asking whether a feature or option exists ("can users…", "is there…"), a step page that shows the control counts as evidence for "yes".
- **B.** The check may open a report or block flow and follow it up to its final send button, never pressing it, to see the real options.
- **C.** A test account can be marked with its exact age and as "untouched" (read-only). Its current settings then prove the platform's defaults, and the judge is told the account's age and status.

## Non-goals

- No phone-app checking; the web app only.
- No real reports, blocks, messages or posts, ever.
- No change to how the score is computed; "partially" still counts as wrong.

## Anti-goals (would count as failure even if it works)

- The judge says "yes" because something merely sounds related, or because a help page hints at it, where no control or statement was actually shown.
- Any action that reaches TikTok's moderation or a real person: a report filed, a block applied to a real person, a message sent.
- An "untouched" account whose settings SafetyAudit itself changed.

## Constraints

- The safety rules refuse unless an action is positively safe (appSafety.ts and its word lists). B must keep that default.
- The judge prompt lives in assess.ts (APP_SYSTEM_PROMPT); its rules are numbered. A change needs a new prompt version (APP_PROMPT_VERSION).
- Test accounts live in Supabase. A new column needs a migration and a field on the test-account form (frontend), so the screen-change rules apply: confirm with the user, dark mode, responsive.
- Paid runs only after the user's yes. Tests use fake data, the fake social app and the fake AI.

## Approaches considered

1. **Prompt-only:** tell the judge to be less strict. Rejected: it raises "yes" without more evidence, which is the first anti-goal.
2. **Evidence-first (chosen):**
   - A: the judge credits a control only when a step page shows it, and the quote names it.
   - B: give the check real evidence by letting it walk flows safely.
   - C: give it an account whose state proves the defaults.
3. **Human-confirmed answers:** a person confirms each answer in the app. Not chosen as the main path, because it doesn't make the check itself better. It stays possible later for ground truth.

## Design

### A. Judge credits a shown control

- New app-judge rule 9, for items asking whether a feature, setting or option exists or can be used:
  - if a step page (not a help page) shows the control, by its name (a "Report" menu entry, a "Family Pairing" tab, a "Who can send you messages" setting), answer "yes";
  - quote the control's name from that page;
  - it doesn't matter whether SafetyAudit was refused going further.
- "Partially" only when the item has several parts and a part is not shown. For example, "report a video, comment or account" where only the account report was seen: say which part is missing.
- Rule 6 (defaults) is unchanged, so a shown control never proves a default.
- **Measured** by re-judging the stored TikTok run with the existing scripts/reassessApp.ts (tune items only; about 20,000 judge tokens, after a yes).

### B. Walk a report or block flow up to its last button

- A new step kind for the check's AI, or a narrower rule on click (builder's choice). Opening a report flow is allowed only when:
  - **the target is one of the project's test accounts or its content** (decided by the user, 2026-12-11). Today's own-accounts rule (appSafetyTargets.ts) stays as it is; only the destructive-word refusal of "report" (appSafetyWords.ts) gets this narrow exception;
  - the control opens a menu or dialog, judged by what appeared after the click. If the click changed nothing visible, or showed a "reported" or "blocked" message, the run is stopped and the event is recorded loudly.
- Inside the flow, choosing a reason or option is allowed. The final send control (Submit, Send, Report, Confirm, Done) is always refused, and the dialog is closed.
- **Setup by the user:** SafetyAudit never posts, so the user posts one video and one comment by hand from a test account. That gives B something to open the report menu on, for videos and comments as well as accounts.
- **Blocking:** today's rule, that blocking another test account is allowed (it affects only the test accounts), is unchanged. The anti-goal "a block applied" means a block on a real person. *(My call, from the builder check.)*
- Steps in such a flow are labelled, so the judge sees "opened the report options (not sent)".

### C. A test account of known age, kept untouched

- Test accounts get one new field: "untouched" (default off), meaning "never change this account's settings; it shows the platform's defaults". The exact age already has a field.
- **The account is a new 13–15 TikTok account** (decided by the user, 2026-12-11): only that age proves the under-16 defaults. The user creates it, enters its exact age, and marks it untouched.
- **"Untouched" is checked, not just claimed** *(my call, from the builder check)*. The flag is refused, with the reason, if SafetyAudit's own change records show it ever changed that account's settings, even a change it later put back. The judge is told "untouched since added to SafetyAudit", not "never changed", because changes made outside SafetyAudit can't be known.
- When an account is untouched:
  - the check refuses every toggle, select, type or save on it, with a clear reason;
  - it may only read and open.
- The judge is told each account's label, age group, exact age (if known) and whether it is untouched. Rule 6 then allows "yes" or "no" for a default when the untouched account's page shows the setting.
- The user creates the teen account on TikTok and enters it in SafetyAudit (sign-in and password are theirs to type).
- Screens: the test-account form gets an "untouched (shows defaults)" checkbox and an age field if it is missing. This follows the project's design system, dark mode and responsive rules, and the exact change is confirmed with the user before editing.

## Order and measurement

1. A, then re-judge the stored run (tune items).
2. C's code, then the user creates the 13–15 account and marks it untouched.
3. B, then the user posts one video and one comment from a test account.
4. One paid run on a held-back sample from the 28-item Australia pool, after a yes. Its project needs an app source and test accounts first.

## Left to the builder

- Exact wording of rule 9.
- How B detects "a menu or dialog opened" (reuse the menu or panel notes in appStepNotes.ts).
- Migration naming.
- Test layout.
