# Live hand-off at bot checks in website runs: design

Date: 2026-12-14. Status: draft for approval (builder check answered).

## Intent and why

An AI app check started from the SafetyAudit website runs in a hidden Chrome on the server (Railway).
When the app shows a bot check (a slider puzzle, "verify it's you", a code prompt), that item stops at once
and is marked "blocked access". On a real app this happens often, so website runs lose items that a person
could have unblocked in seconds.

SafetyAudit must never solve a bot check itself, pay a solving service, or hide that its browser is automated.
So the only fair way through is a person. This feature lets someone on the project clear the check live, from
the website, while the run waits; the run then carries on from the page behind the check.

It is for every auditor using the online website, each on their own computer, with nothing to install. No
one can see the server's machine, and a helper or extension would be a burden on every auditor, so the live
browser is shown inside the website.

## Goals

- While a website run works, the run panel shows a live picture of its browser (watch only), so the auditor
  can follow what the AI does, like a second browser window.
- When a website run meets a bot check, the run pauses on that page (up to 5 minutes, as the audit-Chrome mode
  already does) and the AI spends nothing while it waits.
- The run panel shows a "Waiting for you" box with what the page asks, a countdown, and a live picture of the
  server's browser page.
- Anyone with access to the project (head auditor or auditor) can click, type and drag on that picture; their
  input goes to the real page.
- When the check is gone, the step records that a person cleared it and the item carries on.
- If no one clears it in time, the item is marked blocked and the run moves on, exactly as today.

## Non-goals

- SafetyAudit solving, guessing or pre-filling any check, or using a solving service.
- Hiding automation (stealth plugins, faked browser fingerprints).
- Control of the run's browser while the AI works. Watching is always possible during a run; control is
  possible only while the run waits at a check, and only on that page.
- Notifications (email, push) that a run is waiting. The person watches the run panel.
- Changing how the audit-Chrome mode works.

## Anti-goals (a failure even if it works)

- Anyone outside the project seeing or controlling the page.
- Control that stays open after the check clears or the wait ends.
- What the person types (a code from their phone) being stored, logged, or sent to the AI.
- Live pictures being kept. Only the normal step screenshots are saved.
- A run that never ends because it waits forever.

## How it works today (what this builds on)

- Runs are queued and executed inside the same server process that answers the website's API
  (Express). Railway runs exactly one copy (`numReplicas: 1`), so an API request can reach the run's live
  browser page in memory.
- Each test account has a session in the run's session pool (`AppSessionPool` / `AppSession` in
  `appSession.ts`) with the live Playwright `page`, `screenshot()` (masked: typed credentials hidden) and
  `currentUrl()` (secrets hidden).
- `detectBlock(view)` (`appSafetyBlock.ts`) names a bot check; `runCheck` (`appCheck.ts`) has
  `waitOutBlock` / `waitForBlockToClear`, used only when `blockWait` is set, which today is only own-Chrome
  mode (`blockWaitSetting()` in `appRunner.ts`). The wait polls the page every 2 s for up to
  `APP_BLOCK_WAIT_MS` (5 min), records a "Waiting for you" step, and on clearing records
  "A bot check showed; it cleared…" and carries on.
- The website polls the run's state every few seconds (`useEvidence.ts`) and shows progress in the run panel
  (`AppRunSection.tsx`, `RunFooter.tsx`).
- Project access: `onProject(BOTH)` allows head auditors and auditors.
- The frontend has no dark mode. Responsive layout still applies.

## Approaches considered

1. **Live view in the website (picked).** The server sends pictures of the paused page; the person's clicks,
   keys and drags are sent back and replayed on the page. Nothing to install, works from any computer, reuses
   the existing wait. Largest build; slider drags may feel a little laggy; a data-centre address may meet more
   checks than a home connection.
2. **The run uses Chrome on the auditor's computer** through a small helper. Reuses own-Chrome mode, feels
   natural and meets fewer checks, but needs an install, a computer left on, a way for the server to reach it,
   and gives the server control of a browser on the auditor's machine.
3. **Solve elsewhere and copy the sign-in over.** Dropped: checks are often tied to the browser and address
   that met them, and it means moving sign-in cookies around.

The user picked 1 ("A"), and that anyone on the project can clear the check ("everyone"). Asked again with
"this is for every auditor online, nothing installed", the user chose the live view in the website, watchable
for the whole run and controllable at a check, over an install-based Chrome extension.

## The design

### Server: the waiting check

- Website runs get a `blockWait` too (5 minutes, polling every 2 s), not only own-Chrome runs.
- While a check waits, the run holds a **hand-off** in memory: run id, project id, the account's session, the
  block reason, and the deadline. There is at most one hand-off per run. It ends when the page clears, the wait
  runs out, or the run stops; once ended, every live-view request for it is refused.
- The run's state the website already polls says the run is waiting, with the reason and the time left, so the
  panel knows to open the box.

### Server: bot-check providers may load while a check waits

- Website runs use the locked-down browser, whose guard lets frames load only from the app's own addresses and
  its login domains. Many puzzles load in a frame from a bot-check company, so they would show blank.
- While a run waits at a check (and only then), the waiting page may also load frames from a fixed list of
  bot-check companies: the providers `CAPTCHA_FRAME` already names (reCAPTCHA, hCaptcha, Cloudflare Turnstile
  and challenges, Arkose / FunCaptcha, GeeTest, DataDome, AWS WAF, PerimeterX, Meta's captcha). Requests go
  through the same Node path and guard as every other request (no private or internal addresses).
- The allowance ends when the wait ends, whether the check cleared, the time ran out or the run stopped. It is
  a change to the security rules and gets its own tests: allowed during a wait, refused before and after, and
  refused for any address not on the list.

### Server: the live view (new routes, all `onProject(BOTH)`)

- **Watch picture (any time the run is checking items):** a JPEG of the page the AI is on, plus its width and
  height. Not stored. The website asks for it about once a second while the run panel is open.
- **Picture while waiting:** the same, about twice a second. Masking: password and secret fields are painted
  over with the page's scripts left running, so a puzzle keeps working. If a password field is on screen, the
  full masking of step screenshots is used instead (it pauses the page's scripts for the moment of the shot).
- The input routes below are refused unless that run has an open hand-off.
- **Click:** a point on the picture, scaled to the page, clicked once.
- **Keys:** typed text and a few named keys (Enter, Backspace, Tab, arrows), sent to the focused element. Not
  logged, not stored, not passed to the AI, and left out of any step text.
- **Drag:** a recorded path (points with times since the press) replayed as mouse down, moves at the same
  timing, mouse up. The path has a cap on points and on total length of time.
- Every input checks the point lies inside the page, and the run's hand-off is still open, before it touches
  the page. Input stays on the waiting page: it never opens a new address by itself (a click that would leave
  the app is still subject to the existing guard).

### Which blocks wait, and how often

- Human checks, puzzles, "verify it's you" and code prompts wait for a person. A locked account or a
  "suspicious activity" page stops the item at once: it cannot be cleared on the page.
- The first check in a run waits up to 5 minutes. If nobody opens the waiting box during that wait, later
  checks in the same run stop at once, so an unwatched run does not spend its 30-minute limit waiting. If
  someone did open it, later checks wait too.

### When the check clears

- The existing wait sees `detectBlock` return nothing, records a step "The bot check was cleared by a person on
  the project, and the check carried on" (no name of who, no input), closes the hand-off and carries on.
- If the time runs out, the hand-off closes and the item ends as "blocked access", as today.

### Website: the live picture and the "Waiting for you" box

- While the run checks items, the run panel shows the live picture (watch only) under the progress line.
- When the polled state says the run waits at a check, the picture becomes the "Waiting for you" box; it goes
  back to watch only as soon as the run carries on.
- Contents: the reason in plain words, a countdown, the live picture, and one line: "SafetyAudit never solves
  this itself. Clear it here and the check carries on."
- On the picture: a click sends a click; a drag is recorded while the button is held and sent when released;
  typing while the picture has focus sends keys. A small "Sending…" state while an input is on its way.
- Responsive: the picture scales to the panel width on phone, tablet and desktop, and points are scaled back.
  No dark mode in this frontend.

```
┌ Waiting for you ───────────── 4:12 left ┐
│ The app asks to prove you are human.    │
│ ┌─────────────────────────────────────┐ │
│ │   [live picture of the app page]    │ │
│ │   drag / click / type here          │ │
│ └─────────────────────────────────────┘ │
│ SafetyAudit never solves this itself.   │
└─────────────────────────────────────────┘
```

## Constraints

- No app names in the app-check code (existing guard test).
- Never print or store typed input or credentials; screenshots stay masked.
- Tests use the fake social app and fake data on this machine; no Claude key, no real apps.
- Paid live runs only with the user's yes, as now.

## Calls made by the author (check these)

- Lighter masking for live pictures (scripts left running), full masking when a password field is on screen.
- An unwatched first wait turns later waits in the same run off.
- Locked-account and "suspicious activity" pages do not wait.
- "Cleared by a person" is recorded only when someone actually sent input; otherwise "the check cleared".
- Two people sending input at once: inputs are applied one at a time in the order they arrive.

## Left to the builder

- Exact route paths and payload shapes; the picture size and JPEG quality; the poll interval within "about
  twice a second".
- The caps on drag points and drag time.
- How the run's state carries "waiting" (a field on the polled run view, or a new status value) as long as the
  panel can tell waiting from running.
- Where the hand-off registry lives, as long as it is per process and cleared when a run ends.
