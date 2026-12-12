# App check that works on any app: design

Date: 2026-12-14. Status: approved in conversation, not yet built.

## Intent and why

SafetyAudit's app check signs into a real app (such as TikTok) with test accounts, explores it with an AI, and answers checklist items ("Accounts of users under 16 are private by default") from what the app shows. A judge AI answers each item from the recorded steps, and a second check confirms the judge's answer against the quotes.

Since 2026-12-11, every live TikTok run exposed a new failure, and each was fixed on its own:
- robots.txt timeouts;
- the token budget;
- judge rules 9, 10 and 11;
- the second check's account facts;
- untouched accounts and saved sign-ins;
- tab and hover wording;
- one-page settings tabs;
- repeated clicks;
- the sweep record at the token cap.

The score moved between 1 and 3 of 6 and never settled. The owner's concern: patching one symptom at a time fits SafetyAudit to TikTok and to a few features, a bias that makes it useless for other apps. This design addresses the root causes once, in a way that does not depend on any one app.

## Root causes found

| # | Root cause | Symptoms seen |
|---|---|---|
| 1 | The check relies on guesses about how apps are built | Settings assumed at "/settings" as linked pages (TikTok: "/setting", tabs on one page); a click either opens a page or a menu (TikTok's tabs only scroll, so steps read "page unchanged"); buttons clickable straight away (TikTok's "more" needs a hover) |
| 2 | Every item explores from zero, with a fixed budget | All 6 items re-opened /setting and re-clicked "Privacy"; the last item hit the run's token cap; "every settings section opened" depended on one item's route |
| 3 | No single definition of proof | Judge rules 6 to 11 added one case at a time; the second check withdrew correct answers it could not see the basis of |
| 4 | Measured on one app with about 6 items | Score swung 1, 3, 2, 1, 3 of 6 on the same items; every fix was tuned to TikTok |
| 5 | Real-world friction treated as surprises | robots.txt and network timeouts, sign-in and "verify it's you", puzzle checks, no test content to report on |

## Goals

- Answers rest on what the app shows, for any app reached through a browser, not only TikTok.
- Exploration done for one item is never repeated for the next.
- One written proof rule per kind of claim, shared by the judge and the second check.
- Every change measured on more than one app, with held-back items.

## Non-goals

- Native mobile apps (the check stays browser-based).
- Solving captchas or bot checks automatically: a person passes them.
- A new user interface. Any UI change is confirmed separately.

## Anti-goals (a failure even if the score goes up)

- Any code or prompt that names a specific app (TikTok, Instagram), or a site-specific address or label.
- Tuning on held-back items, or always scoring the same fixed items (memory: vary the scoring checklist).
- Clicking, reporting, messaging or changing anything that touches real people's content, or changing an untouched account.
- Paid runs without asking first, or larger runs than needed (memory: minimal Claude key usage).

## Constraints

- The judge and explorer run on Claude (claude-sonnet-5-5 at $2/$10 per million tokens). Screenshots cost about 1,400 tokens each.
- Existing safety rules stay in force: no destructive actions, no settings changes on untouched accounts, report flows stop before the final send, sign-in only through saved test accounts.
- Tests use fake data and the fake social app. Real apps are used only in paid runs the owner approves.
- Each stage goes through: plain-language plan, implementation plan, test plan, TDD, review and verification, each approved.

## Approaches considered

1. **Keep fixing each failure as it shows up.** Cheapest per step, but this is what produced the TikTok bias. Rejected.
2. **Shared run memory only (the owner's idea).** Fixes the repeated exploration (cause 2) but leaves causes 1, 3, 4 and 5. Kept as stage 1 of the chosen approach.
3. **The complete staged plan (chosen).** Measure across apps first, then the shared memory, one proof model, exploring that works on any app, and friction handled as normal states. Each stage is built and measured on its own.

## The design, in stages

### Stage 0: measure across apps first

- **Known answers for two real apps:**
  - TikTok: the existing 6 items plus the 31 Australia items;
  - Instagram (web): a new set of 15 to 20 items, with answers sourced from Instagram's own help pages and quoted, mixed yes and no.
- **The fake social app in three layouts:**
  - (a) settings as separate linked pages;
  - (b) every section on one page reached by tabs;
  - (c) collapsible sections, pop-ups and hover-only buttons.
- **Held-back items:** each app's items are split into tuning items and held-back items. The split is stored, and held-back items are never used while fixing.
- **Score reports** show each app on its own: right, wrong, no answer, and cost.
- **Acceptance rule:** a change is kept only if no app's held-back score drops, and the code names no app.

### Stage 1: one shared memory per run (the owner's idea)

- **Every page any item opens is saved once per test account.** A page seen again with the same content is not saved again. Each saved page keeps its step, its controls with their states, its screenshot, and the account that saw it.
- **The explorer is told what has been seen.** Before each item, it gets a short list of screens already saved for the account in use (address, title, sections or tabs read). It goes somewhere new, or finishes straight away when the saved pages already answer the item.
- **Each judge reads the whole run.** For each item, the judge gets the most relevant pages from all steps of the run (the existing page ranking, given the whole pool), plus the screenshots of the 2 to 3 most relevant pages, sent as images. The text of all pages stays the main evidence.
- **Coverage is tracked per account per run.** "Every settings section found was opened" becomes a fact per account per run, not per item.

### Stage 2: one proof model

One fixed list of claim types, each with one proof rule and a top confidence. It is written once and used by both the judge and the second check, replacing judge rules 6 to 11:

| Claim type | Proof | Top confidence |
|---|---|---|
| Exists or can be used | The control is seen on a step page, with the app's own words for what it does. Flows are never walked to the end. | high |
| Current state of a setting | The setting's state as shown, for the account named | high |
| Default for an age group | The setting's state on an untouched account of that age group | high |
| Not offered to an age group | A page saying so, or a full sweep of an untouched account of that age group finding nothing | high (statement) / medium (sweep) |
| Does not exist | A full sweep finding nothing | medium |

- Every claim type gets its own app-independent tests.
- The answer records which claim type it used, so auditors can see the basis.

### Stage 3: exploring that works on any app

- **A short mapping pass per test account at the start of a run.** It opens every navigation entry, tab, collapsible section and pop-up, hovers to reveal hidden controls, and scrolls long pages. It uses only signals every web page has (tab, menu and expandable roles and states, links within the same area), never addresses or names of a particular app. It runs under the same safety rules, with its own step and token budget shared by all items.
- **The settings area is recognised by what it holds** (many switches, privacy or safety headings), not by its address.
- **Every action is described by what changed on screen:** new text, removed text, text scrolled into view, or a control's state. This one comparison replaces the per-case wording and the special "page unchanged" rules.
- **Items then explore only from where the map ends.**

### Stage 4: friction as normal states

- **Captcha or "verify it's you":** the run pauses for a person and then continues. This already works in the audit Chrome; it becomes the standard behaviour and is shown in the run's status.
- **Network failures retry,** and a single failure never removes a whole source for the run (robots.txt already follows this; it becomes the rule everywhere).
- **A setup checklist per project** lists what must exist before a run:
  - test accounts by age, and which are untouched;
  - test content to report on (for example, one video and one comment posted from a second test account).
  A run warns which items cannot be checked without it.

## Order and measurement

The stages run in order 0, 1, 2, 3, 4:
- Stage 0 first, so every later stage is measured fairly.
- Stage 1 next: the largest gain at low risk.
- Stage 2 is small, and makes the judge consistent before exploration changes.
- Stage 3 is the largest change, measured on both apps.

Each stage ends with a paid scoring run on both apps (asked for first), at the smallest sample that gives a readable result.

## Decided by the owner after the builder check

- **Help pages stay valid proof, scored separately.** An answer resting on the app's own help pages is marked "help page" (a seventh proof basis, alongside the claim types). Score reports show two numbers per app: answers proven in the app, and answers proven only by help pages. Improvements are judged on the in-app number.
- **The pass rule for a stage:**
  - Before and after are run on the same fixed held-back set: about 12 items per app, on TikTok and Instagram, once each. That is about 48 item-runs, roughly $6 per stage.
  - A stage is kept if right answers (in-app) rise and wrong answers do not rise on either app.
  - The held-back sets are fixed in stage 0 and never used while fixing. Tuning runs keep using varied samples from the tuning items.
- **Instagram setup:** the owner creates the Instagram test accounts, including an untouched under-16 account, and adds them in SafetyAudit. The builder drafts 15 to 20 expected answers, each quoting Instagram's own help pages, and the owner approves them before use.

## Calls made after the builder check (author's calls, open to correction)

- **Judging stays per item, right after its check.** The judge reads every page saved so far in the run, not pages from items checked later. Stage 3's mapping pass fills the memory before the first item, so even item 1 sees the mapped app. A run stopped midway still leaves its judged items.
- **Pages seen after a check changed a setting** (only possible on accounts not marked untouched) are kept in the memory but marked "seen while a setting was changed". They are never used for a "current state" or "default" claim.
- **Items that fit none of the claim types** (what one account can see of or do to another, sign-up questions, items needing content) get a sixth type, "observed behaviour": proof is a step page showing that behaviour happening for the named accounts, top confidence high. Anything else is answered "no answer", never guessed.
- **Safety rules keep recognising settings by address,** as now. Recognising settings by what they hold is used only to steer exploration, never to allow a click. If the safety rules refuse something an app needs, the run reports it so the rule can be widened on purpose.
- **The mapping pass stays in the account's own areas:** navigation, settings, profile, and the account's own content. It never opens menus on other people's posts. Content menus are left to items, under the existing report-flow rules.
- **The three fake-app layouts are free automated tests** (fake AI, as in the existing accuracy test). They guard against regressions and app-shaped code. They are not scored in paid runs.
- **"No code names an app" applies to new and changed code.** The scoring scripts are renamed to app-neutral names in stage 0, and existing TikTok comments are removed as the files they sit in are touched.
- **The stage 4 setup checklist** is backend config per project, plus a warning line in the run's status and score report. No new screen. Any UI for it is a separate, confirmed change.

## Left to the builder

- How pages are matched as "the same content" (exact text, or text without counters and timestamps).
- The exact token and step budgets of the mapping pass, within the run's cap.
- Where the shared pool lives (in memory per run, or the existing page tables with a run-wide index).
- The wording of the explorer's "already seen" list, within the history line limits.
