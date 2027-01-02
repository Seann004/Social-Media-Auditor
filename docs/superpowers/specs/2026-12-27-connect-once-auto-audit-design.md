# Connect an app once, then choose a checklist and it audits itself: design

Date: 2026-12-27. Status: approved as a plain-language plan on 26 Dec 2026. The technical decisions under it are
marked "my call" where the plan left them open.

## Intent and why

An auditor should enter a test account once, then only choose a checklist. Today a person is needed at almost every
step. Measured read-only on the live data:

| What needs a person today | What the data shows |
|---|---|
| A check takes at most 10 items, and each answer is accepted by hand | 122 items need 13 checks started by hand. Only 2 answers were ever accepted |
| Every item opens the app live | About 2½ minutes an item. Judging from screens already saved takes about 8 seconds |
| Sign-ins don't last | They are kept only when a check ends normally. One account is locked after its password was typed in 5 checks |
| A server restart ends the check | It ended the last check on the live site |
| Test accounts belong to one project | The same login is stored separately in 4 projects |

## Goals

- First time on an app: add the test account, press Connect, sign in once.
- Every time after: create a project, choose the platform and checklist, tick "Audit it automatically". A notice says
  when it is finished.
- Every item ends with an answer or a stated reason. Nothing is lost when a server restarts.
- A password is typed by SafetyAudit at most once a day per account, and never again after a refusal.

## Non-goals

- Answering items that need company records or a second person's judgement. They are listed with the reason.
- Several audits at once. One long job runs at a time on a server, as today.
- Any change to checks of public pages or code repositories.

## Anti-goals (a failure even if it works)

- SafetyAudit solving a bot check, using a solving service, or hiding that its browser is automated.
- A state that says "Connected" when nobody is signed in.
- A person's answer changed by the AI, or an AI answer that can't be told apart from a person's.
- A password, a code or a saved sign-in in a log, an error, an answer of the API, or a notice.
- An audit that spends money without a limit, or keeps running after Stop.

## Constraints

- One Supabase database is shared by the live server and any server on the project owner's computer. Migrations are run
  by hand, once. The live site must keep working between the migration and the push.
- Railway runs one copy of the backend, restarts it on failure, and gives no warning before a restart.
- No file under `backend/src/features/evidence` may name a real app (`noAppNames.test.ts`).
- Automated tests never call a paid AI, never reach the network and never touch the real database.
- The website has one light theme; every screen works at phone and tablet width.

## Approaches considered

1. **Collect first, then audit (picked).** SafetyAudit saves the app's screens in the background; audits read the saved
   screens and visit the app only for what is missing. A sign-in problem or bot check can't stop an audit. The biggest
   build, and useful only if a sign-in lasts on the live server, which is tested first at no cost.
2. **Keep live audits, remove our limits.** Smaller, but a bot check can still stop an audit, and 122 items cost $21–24
   each time.
3. **Only test the sign-in first.** Kept as the first step and stop point of approach 1.

## Order and stop point

Part 1, then a free test on the live site (connect two apps once; "Check again" after a restart and a day later). If an
app refuses the sign-in there, stop and choose again; the likely choice is saving that app's screens from the owner's own
computer, which shares the database. Parts 2 to 5 are built and tested on the practice app meanwhile. Before each push and each paid run
the owner is asked.

---

## Part 1. Connect an account once

### The saved sign-in

- `SavedSignIn = { cookies, origins }`, sealed as before under the account's own label. New blobs carry `v: 2`; an old blob
  (a plain cookie array) still opens as `{ cookies, origins: [] }`.
- Taken with Playwright's `context.storageState({ indexedDB: true })`; if that throws, without IndexedDB. Put back with
  `context.setStorageState()` before the first page. Cookies and origins outside the app's scope are dropped.
- My call: at most 2 MB sealed. A bigger one drops IndexedDB first, then local storage. Cookies are always kept.
- `save` answers whether it worked. Runs ignore a failure; Connect doesn't.

### Is the account signed in?

`looksSignedIn(visitor, account)` compares the app's start page as a visitor sees it with the account's own, and answers
one of three:

| Answer | When |
|---|---|
| `connected` | the visitor's page offers a sign-in, and the account's page offers none of it and has no password field |
| `signed_out` | the account's page has a password field, or a sign-in control the visitor also sees |
| `unsure` | the account's page is a block page or empty, or the visitor's page offers no sign-in to compare with |

A sign-in control is a button or link whose whole name is "Log in", "Sign in" or the same with a short tail ("Log in to
…"). "Login activity" is not one. `unsure` always carries a sentence saying why.

`confirmSignedIn` opens the account's page in a fresh session first, and the visitor's only when it is needed. Neither
session borrows the audit Chrome's profile. When the only sign of being signed out is a control (no password field), it
looks a second time after 5 seconds, because some apps draw their signed-out page first. It gives back the sign-in as it
is after the check, since an app may renew its tokens.

### Connect, Check again, Reconnect

- Connect opens the existing sign-in window. **Done** checks the sign-in first. `connected`: saved, recorded, window closed.
  `signed_out`, or saving failed: the window stays open and says why. `unsure`: the window stays open, says why, and offers
  **Keep it anyway** (my call: without it, an app that shows visitors no log-in could never be connected).
- The window's session never borrows the audit Chrome's profile, whose sign-in was never saved. Nor does a run whose account
  is connected: it uses the saved sign-in.
- If the app's page can't be opened on this server, Connect answers with that sentence instead of a general error.
- **Check again** runs the same check on the saved sign-in. `connected`: recorded with the time. `signed_out`: the account
  becomes `needs_reconnect`. `unsure`: the state stays, and the reason is shown.
- Neither may start for an account in use. One that needs reconnecting is never in use: runs have stopped using it, so it
  can be reconnected at any time, also during a long audit. One that isn't connected yet is in use only while a check started
  by hand runs on the project or on one that shares its accounts: saving screens and audits open connected accounts only, so a
  second account can be connected while the first one's screens are being saved. A connected one is in use while anything runs
  there, except an audit that waits for the next day. A check can't start while a window is open. All of it is decided under
  the project lock.

An account's `connection` is `not_connected`, `connected` or `needs_reconnect`, with a note and the time of the last good
check. Existing accounts start as `not_connected`. Checks started by hand keep working for them. A new password or login name sets
the account back to `not_connected` and clears its sign-in, as today.

### The password is typed at most once a day

A gate stands in front of every typed credential, SafetyAudit's own and the AI's (`act()` in `appCheck.ts`):

- The try is recorded in the database **before** the password is typed, with a compare-and-set, so two servers never both try.
- Allowed only when the account isn't `needs_reconnect` and wasn't tried in the last 24 hours.
- After the click, the form gets 10 seconds to go away. Gone: `connected`, and the sign-in is saved at once. Still there, a
  lockout message, or a code or puzzle nobody cleared: `needs_reconnect`.
- One rule covers the rest: when an account shows a sign-in form and the password may not be typed, the account needs a person.
  It becomes `needs_reconnect`, is left out of the run, and the head auditor gets one notice.

Only time, or a new password or login name, ends the 24 hours. A good sign-in doesn't: when an app signs the account out
again the same day, a person is needed. A password or login name can't be changed while the account is in use.

### When a run saves the sign-in

After every item and at the end, but only for an account that was seen signed in and hasn't shown a sign-in form since. So a
run whose account was signed out never overwrites a good sign-in.

### Sharing connected accounts between projects

Which accounts a project uses, first match wins:

1. its own, if it has any;
2. those of the project it is linked to, if that project still has accounts and the same head auditor;
3. those of the most recently connected project with the same head auditor and the same platform name (offered; the link is
   stored when a run starts);
4. none: the set-up form.

- A linked project uses the holder's app address and login domains, not a copy.
- Shared accounts are shown without their login name, and edited, removed or reconnected only in the project that holds
  them. Someone who can't open that project sees no name for it.
- "Use other accounts for this project" opens the project's own form. Its first own account ends the sharing.
- An account can't be removed while a project sharing it has a run in progress.
- Starting a run or a window takes the lock of the project holding the accounts too, and a window open there counts for
  every project that shares them.

### Notices

`account_reconnect` goes once per episode to the head auditor of the project holding the account, under the bell and by
email where email is set up. It names the account's label, the app and the reason. Auditors get the bell too.

## Part 2. Long jobs carry on after a restart

- `Evidence_Run.kind`: `check` (default), `collect`, `audit`. `server` names who runs it; `lastSeenAt` is its sign of life.
- `serverName`: Railway's service id, else the computer's name. A redeploy keeps the name, so the new copy takes over.
- Every 30 seconds a server marks the runs it is working on **and** those waiting in its queue.
- A keeper looks every minute for runs of its own name that have been silent for 2 minutes and aren't in its own hands. It claims
  one by comparing `lastSeenAt`, then: `collect` and `audit` go back in the queue; `check` ends as failed with
  "The server restarted…".
- Starting a server no longer fails other servers' runs. A run with no server name (made before this) keeps today's age rule.
  A run of any other server that has been silent for 10 minutes is lost, and is ended when someone opens the project or
  starts a new run: a check as failed, an audit with the answers it has. A server never ends its own runs that way; its
  keeper deals with them. A server whose run was ended elsewhere stops working on it and writes nothing more.
- A long job gives way after 20 minutes when others wait: it goes to the back of the queue at the next item.
- `resumeAfter` lets an audit wait for the next day outside the queue. The token count carries on from the stored one.

## Part 3. Save the app's screens

- A `collect` run opens each connected account, walks every settings section (the tour that exists), then up to 15 main
  pages (links of the app's own site that repeat across its pages, skipping anything the safety rules or the sweep skip), then the
  help, safety and policy pages that fit the checklist (up to 60). It uses the check loop with no item and no AI, and records
  steps that belong to no item.
- It starts by itself after an account is connected, and before an audit when the newest one is older than 7 days. It
  doesn't count against the day's runs and never becomes "the last run". While it works it re-reads the account list,
  so a second account connected meanwhile is included.
- An account must be signed in before its screens are saved, or before it is used for a visit. When it isn't, SafetyAudit
  tries the saved password under the once-a-day rule. If that doesn't work the account needs reconnecting, and no visitor's
  page is ever saved under its name.
- After a restart it skips the accounts it has finished and starts the interrupted one again, at most twice. Settings that a
  cut-off walk or visit changed are put back first. Between accounts it gives way to waiting runs, as an audit does.
- At a bot check it leaves that account and goes on. An app's daily time limit ends that account's walk too.
- An audit reads, for each account, its newest complete walk, or without one the newest that saved anything. So a bot check
  while saving again never hides the good screens before it, an account that needs reconnecting is still judged from its last
  screens, and the App section shows how old the oldest of them are.
- My call: screens are saved in a tall window (1280 by 2000), so one picture shows a whole settings page. An answer read from
  a saved screen comes with that picture. It has no close-up, because the saved page can't be opened again.
- Screens belong to the project that saved them. A project that shares its accounts reads them too (since 2 January 2027), because only the project that holds an account can save its screens; the pictures stay open to the holder's members only. Removing a project removes only its own.

## Part 4. Audit the whole checklist

### One audit, item by item

`jobState` on the run keeps what a restart needs: items waiting for a visit, how often each was visited, accounts set
aside. A stored suggestion means the item is done.

1. **First pass.** For each item, the AI gets the 60 saved screens that fit it best, the settings-walk records and the
   fitting help passages, and answers under today's rules. A yes or no with a verified quote that the second check didn't
   doubt is stored, and so is "not applicable". Otherwise the item waits.
2. **Visits.** Each waiting item gets one check in the app, with nobody waited for at a bot check. The account that met
   it is not used again in this audit; one reconnected meanwhile is used from the next visit. The item is then judged with
   the saved screens and the new steps, and stored whatever the result. A visit cut off by a restart is tried once more,
   then stored with that reason.
3. **Not visited:** items marked `documents`, and items the kind check is confident the app can't show (they show only in its
   code, or nowhere). Their first-pass result is stored as it is, with that reason.
4. **Twins** (items an admin linked as the same requirement) are answered once and copied.
5. An earlier proven answer isn't replaced by "couldn't find it".

- An app's daily time limit on one account sets it aside. When no account is left, the audit waits until the next day
  (`resumeAfter`), at most 3 times.
- Budget: $15 by default (`EVIDENCE_AUDIT_MAX_USD`), as tokens at $0.0036 per 1,000. At the limit the rest is listed as
  not checked.
- Estimate shown before the start: items × $0.044, up to a third of the items × $0.185 more. No amount is shown when the
  server's AI is the free one.
- Stop takes effect within about 30 seconds; answers are kept. If the audit's server is gone, Stop ends it directly.
- An audit works in sittings: after 60 minutes, or 20 when others wait, it goes to the back of the queue at the next item
  (my call: it also gives the browser's memory back).
- If no screen could be saved, the audit ends with that reason and has cost nothing.
- An unexpected error ends the audit with the answers it has, never as an empty failure.
- A submitted audit isn't audited any further: the run ends at the next item.
- A whole audit counts as one of the day's runs. Re-assess is refused for one: it has no steps per item. Instead, "Audit the
  N left" starts an audit of only the items the last one didn't check (my call: otherwise the first pass is paid twice).
- At the end, also when it failed, a notice (`audit_finished`) goes to the person who started it and the head auditor.
  Nobody is told about an audit they stopped themselves.

### On the website

The App section's main button becomes "Audit this checklist"; picking items moves under "Check only some items". Answers show
while the audit runs. Create Project gets "Audit it automatically", unticked, when the platform is already connected.

## Part 5. Fill in the proven answers

- **Proven** means: yes or no, at least one quote, every quote found on its saved page, the second check ran and agreed,
  and no "Needs human review" mark. If the second check failed or is switched off, the answer isn't proven.
- My call, the last condition: a marked answer asks for a person in its own words (a default setting seen on one account, a
  "no" because nothing was found, low confidence). On the two real apps 57 yes/no answers had every quote found, and 18 of
  them carry such a mark (16 are about a default setting). Those stay suggestions, accepted with one click.
- Only a whole-checklist audit fills in answers, right after each item. It never touches an item that has anything of a
  person's: an answer, a decision, a note, findings or a flag. Nor a submitted audit. It may update an answer it filled in
  itself, as long as nobody changed it.
- My call: when a later audit finds another answer that it can't prove, the AI's earlier one is taken back and the new one is
  a suggestion. An unconfirmed AI answer never stands against newer evidence.
- My call: the answer is held in the head auditor's name, who never answers items, until an auditor keeps, changes or adds
  to it. Then its row becomes that auditor's. So it works on a project that has no auditor yet (8 of the 10 projects with an
  app today, and 80 of the 89 app checks were started by a head auditor), and an auditor added later finds the answers there.
- It counts as the AI's while its row is the head auditor's and the item's latest decision has the origin `auto_fill` (with
  no deciding person). Everyone on the project sees it as "Filled in by AI", with its reason and picture. It is left out of
  the agreement score between auditors, and the site's own copying of answers between linked items leaves it alone.
- Only something a person did makes it theirs. Clicking into its box and out again doesn't, and adding a photo keeps the
  AI's pictures.
- The decision is written before the answer, so an answer without its "Filled in by AI" mark can't exist after a crash. If
  an auditor answers in that same moment, theirs stays and the AI's is taken back.
- **Keep** records a person's agreement. **Change** asks for a short reason, as changing an accepted suggestion does today,
  and the AI's reason and pictures go with its answer.
- A filter shows those nobody has looked at. The submit box says how many there are; it doesn't block.
- A draft project moves to "in progress" when its audit starts, as it does when an auditor first answers.

---

## The database: `017_auto_audit.sql`

Additive, safe to run twice, deletes nothing. The code already on the live site ignores the new columns.

| Table | Change |
|---|---|
| `Evidence_Test_Account` | `connection` (default `not_connected`), `connectionNote`, `connectionCheckedAt`, `passwordTriedAt` |
| `Evidence_App_Source` | `sharedFromProjectId` → `Audit_Project`, set null on delete |
| `Evidence_Run` | `kind` (default `check`), `server`, `lastSeenAt`, `resumeAfter`, `stopRequestedAt`, `jobState` |
| `Evidence_App_Step`, `Evidence_App_Change` | `itemId` may be null: saving screens belongs to no item |
| `AI_Suggestion_Decision` | origin may be `auto_fill` |
| `Notification` | kinds `account_reconnect`, `audit_finished` |

## Known risks

- An app may tie a sign-in to a country or address. Connect on the server that will run the audits.
- The same login saved in several projects counts as several accounts, each with its own daily try. New projects share one
  instead.
- The live server's pages have been slow. The connection check says "couldn't check", never "signed out", when a page
  doesn't load.
- "A third of the items need a visit" is an assumption. The paid trial of 10 random items measures it.
- About a third of today's proven answers carry a review mark, so they still need one click each. The trial shows the share
  under the new flow; loosening the rule for default settings read from an untouched account would be a later decision.
- Automated use needs the platform's permission, as the README says.

## How it is checked

- Tests first, with the practice app, a stand-in AI and their own data.
- Through the website on this computer, with the real server and website and an in-memory database: connect once, start an
  audit, restart the server while it saves screens and again while it answers. Every item must end with an answer or a reason.
- On the live site: the free sign-in test, a paid trial of 10 random items, one full audit. Compared with today, when 45 of 100
  and 10 of 43 item checks got an answer on the two real apps. Every filled-in answer of the trial is checked against its
  screenshot, and the number of wrong ones is reported.

## Left to the builder

File layout inside the names the plan lists, helper names, test names, and log wording.
