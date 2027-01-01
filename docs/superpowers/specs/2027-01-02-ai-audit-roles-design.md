# AI checks: the head auditor sets up, the auditor runs

Approved 2 January 2027.

**Why.** The head auditor approves the finished audit, so they shouldn't also run the AI that helps to produce it. Accounts are already shared across one head auditor's projects, so set-up belongs to them.

**Goals**
- Head auditor: app address, code repository, test accounts (add, edit, remove, connect, check, reconnect).
- Auditor: pick items, run, re-assess, clear a bot check, accept or override.
- Both: view set-up, runs, the live picture, answers and proof; stop a whole-checklist audit.
- The server enforces it, with a sentence that says who can.

**Non-goals.** No database change. No Stop for ordinary checks. No auditors added to projects. No dark mode (the app has one light theme, see DESIGN.md).

**Must not happen.** A head auditor who can't see where an AI answer came from; an auditor stuck without being told whom to ask.

## Approaches
1. **Split by role (chosen).** Independent review, one person holds the sign-ins. An auditor waits when an account is signed out.
2. **Auditors do everything, head auditors nothing.** Simplest rule, but sign-ins spread over people although accounts are shared per head auditor.
3. **Both do everything (before).** No waiting, but the reviewer can run what they review.
4. **Hide the buttons only.** Less work, but the server would still start a paid run.

## Decisions
- The tick box "Audit it automatically" on the create project page goes, with the code only it used.
- Saving the app's screens after connecting stays automatic. It uses no AI.
- Labelling items by kind uses the AI, so only an auditor's drawer asks for it.
- Page links (a hidden source) stay with the auditor; permission for them stays with the head auditor.

## Facts (live data, 2 January 2027, totals only)
89 of 109 runs were started by a head auditor (4 only saved screens). 13 of 15 accounts were added by one. 4 of 11 projects with an app have an auditor: the other 7 can't run a check until one is added.
