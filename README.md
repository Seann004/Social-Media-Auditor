# SafetyAudit: Child Safety Compliance Platform

A full-stack web application for conducting structured compliance audits of social media platforms against child safety regulatory frameworks (e.g. eSafety AU, MY PDPA, ONSA Child Protection Code).

---

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React 18 + TypeScript, Vite |
| Styling | Tailwind CSS v3, Framer Motion |
| State | Zustand |
| Routing | React Router v6 |
| Icons | Phosphor Icons |
| Backend | Node.js + Express (TypeScript) |
| Database | Supabase (PostgreSQL) |
| AI Generator | Groq API (`GROQ_MODEL`, Llama) |
| AI Evidence Assessment | Playwright (Chromium) page capture + Groq API (`EVIDENCE_GROQ_MODEL`, gpt-oss-120b) |
| Auth | JWT bearer token from `POST /api/auth/login`, signed with `JWT_SECRET` |
| Email | Brevo (project assignment notifications) |
| Tests | Vitest (unit, integration), Playwright Test (browser end-to-end) |

---

## Project Structure

```
Social-Media-Auditor/
├── frontend/                   ← Vite + React app
│   └── src/
│       ├── features/
│       │   ├── audits/         ← AuditPage (checklist interface)
│       │   ├── auth/           ← Login, Register
│       │   ├── dashboard/      ← Dashboard overview
│       │   ├── evidence/       ← AI evidence panel, suggestion cards, deciding on them
│       │   ├── generator/      ← AI guideline generator (Admin)
│       │   ├── guidelines/     ← Browse compliance frameworks
│       │   ├── guidelineTracking/ ← Versions of a guideline's document, website checks, found PDFs, comparison, checklist versions and their review
│       │   ├── projects/       ← Project list + create audit
│       │   └── reports/        ← Submission reports + compliance scores
│       ├── hooks/
│       │   └── useProjectData.ts
│       ├── layouts/            ← AppLayout, Sidebar, ProtectedRoute
│       ├── lib/
│       │   ├── db.ts           ← REST API client
│       │   └── supabase.ts     ← Supabase auth client
│       ├── store/
│       │   └── useStore.ts     ← Zustand global store
│       └── types/
│           └── index.ts
│   ├── tests/
│   │   ├── unit/               ← Component, hook and store tests (Vitest, jsdom), same folders as src/
│   │   ├── e2e/                ← Browser end-to-end tests (Playwright, network stubbed)
│   │   └── setup.ts
│   └── playwright.config.ts
└── backend/                    ← Express REST API
    ├── supabase/migrations/    ← SQL to run by hand, in order (001 to 013)
    ├── tests/
    │   ├── unit/               ← One module at a time, same folders as src/ (plus benchmarks/)
    │   ├── integration/        ← HTTP routes, whole evidence runs, migration checks
    │   ├── security/           ← AI agent safety rules, address guard, secrets, auth, archives
    │   ├── fixtures/           ← Practice social app, fake GitHub, test sites (also used by the benchmarks)
    │   └── helpers/            ← In-memory Supabase fake
    └── src/
        ├── server.ts           ← All API routes
        ├── features/evidence/  ← AI evidence assessment: capture, assessment, decisions, routes
        ├── features/guidelineTracking/ ← Website checks, found PDFs, PDF reading, comparison, checklist versions, routes
        ├── features/checklistUpdate/ ← Updates a checklist to a newer PDF with Claude, as a draft to review
        ├── features/notifications/ ← Notices in the app and by email
        ├── routes/             ← Similar items and answer reuse routes
        ├── services/
        │   ├── dbService.ts    ← Supabase queries + RPC calls
        │   └── mappingService.ts ← Cross-guideline links and answer reuse
        └── config/
            └── supabase.ts
```

---

## Getting Started

### Prerequisites

- **Node.js** v18+
- **npm** v9+

### 1. Clone the repository

```bash
git clone <repo-url>
cd Social-Media-Auditor
```

### 2. Set up environment variables

**`backend/.env`**
```env
PORT=3000
SUPABASE_URL=your_supabase_project_url
SUPABASE_ANON_KEY=your_supabase_anon_key
GROQ_API_KEY=your_groq_api_key        # Required for the AI features
GROQ_MODEL=llama-3.1-8b-instant       # Model for the generator and the other general AI features
BREVO_API_KEY=your_brevo_api_key      # Project assignment emails
BREVO_SENDER_EMAIL=your_verified_sender_email
JWT_SECRET=a_long_random_string       # Signs login tokens; at least 32 characters (see below)
```

`JWT_SECRET` is required: the server refuses to start without it. Generate one with
`node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`. The AI evidence routes
accept the same login token; they turn themselves off (and answer 503) if the secret is shorter than
32 characters. The AI evidence feature has its own optional variables, listed under its setup below.

| Variable | Used by | Default |
|---|---|---|
| `GROQ_MODEL` | Generator and the other general AI features | `llama-3.3-70b-versatile` in code; `.env.example` sets `llama-3.1-8b-instant` |
| `EVIDENCE_GROQ_MODEL` | AI evidence assessment only (needs `reasoning_effort` and JSON mode) | `openai/gpt-oss-120b` |
| `JWT_SECRET` | Login tokens for every protected route, including the evidence routes | none: required |

**`frontend/.env`**
```env
VITE_SUPABASE_URL=your_supabase_project_url
VITE_SUPABASE_ANON_KEY=your_supabase_anon_key
VITE_API_URL=http://localhost:3000/api
```

### 3. Install dependencies

```bash
cd backend && npm install
cd ../frontend && npm install
```

### 4. Start both servers

**Terminal 1: Backend** (http://localhost:3000)
```bash
cd backend && npm run dev
```

**Terminal 2: Frontend** (http://localhost:5173)
```bash
cd frontend && npm run dev
```

---

## User Roles

| Role | Permissions |
|---|---|
| **Admin** | Manage global guidelines, run AI generator. No access to audit projects. |
| **Head Auditor** | Create and delete audit projects, assign auditors, configure guidelines per project, enable/disable checklist categories, review and approve/reject submissions. Set up the AI checks: the app address, test accounts and code repository. |
| **Auditor** | Answer checklist items, record findings and notes, upload evidence, run the AI checks and decide on their suggestions, submit completed audits for review. |

---

## Pages & Access

| Route | Page | Access |
|---|---|---|
| `/` | Login | Public |
| `/register` | Register | Public |
| `/dashboard` | Dashboard | All roles |
| `/projects` | Audit Projects | Head Auditor, Auditor |
| `/projects/new` | Create Audit | Head Auditor |
| `/projects/:id` | Audit Detail | Head Auditor, Auditor |
| `/guidelines` | Guidelines | Admin, Head Auditor |
| `/guidelines/websites` | Every guideline and the website it comes from | Admin, Head Auditor (read only) |
| `/guidelines/:id/versions` | Versions and website checks | Admin, Head Auditor (read only) |
| `/guidelines/:id/compare` | Two versions side by side | Admin, Head Auditor |
| `/guidelines/:id/updates` | Checklist updates after a new version | Admin, Head Auditor (read only) |
| `/generator` | AI Generator | Admin |
| `/reports` | Reports | Head Auditor, Auditor |

---

## Audit Workflow

```
Create Project → in_progress → (Auditor submits) → under_review → (Head Auditor reviews) → completed
                                                                 ↘ (Rejected) → in_progress
```

1. **Head Auditor** creates a project: selects platform, regulatory guidelines, assigns auditors, sets due date
2. **Auditors** work through checklist items organised by guideline and category
3. Each item supports: **Yes / No / Partially / N/A** responses, a **Flag** for items needing follow-up, findings text, and evidence image uploads
4. Each item has a **Help** panel (audit guidance) and **Traceability** tab (verbatim regulatory clause + clause reference)
5. Once all enabled items are answered, the auditor submits for review
6. **Head Auditor** approves or rejects the submission with remarks
7. Approved submissions appear in **Reports** with a full compliance breakdown

---

## Compliance Scoring

Scores are computed per project from auditor responses:

| Response | Weight |
|---|---|
| Yes (Compliant) | 1.0 |
| Partially | 0.5 |
| No (Non-compliant) | 0.0 |
| N/A | Excluded from denominator |
| Not started / Flagged | Excluded |

```
Score = (compliant × 1.0 + partially × 0.5) / applicable items × 100
```

Color thresholds: **≥ 80%** emerald · **≥ 60%** amber · **< 60%** rose

---

## The auditor's checklist page

An auditor works on one item at a time. Each item is one line: a tick, the question, and the answer or what it needs (*Sent back*, *Flagged*, or the AI's suggestion). The page opens on the first item without an answer, and opening one item closes the one before.

- **The open item** shows, in order: its number, clause and severity above the question, with **Help** on the right (the clause tag opens the clause wording); the head auditor's note if it was sent back; the AI's suggestion, which folds to one line once the answer matches it; the four answers; Findings; photos; then **Add photo**, **Flag** and **Next**. Next goes to the next item without an answer, in another section or guideline if need be.
- **Findings and photos belong to an answer.** Findings typed first are saved once an answer is chosen; photos can be added after that. A flagged item still needs an answer.
- **The filter** above the list offers *All* (the section being read), *Not answered*, *Flagged*, *From earlier audits*, *Flagged by AI* and *Filled in by AI*. All but the first list the whole project, and a choice with no items is hidden.
- **The Sent back tab** appears once the head auditor has sent a question back. It lists those questions with every note, and how many still wait for a new answer.
- **The top row** holds the project name, its notes, how many items are answered, **AI evidence** and **Submit**. Pressing Submit early says how many items are missing and opens the first.
- Scores and agreement are not on this page. They are in Reports, and on the head auditor's page.

The code is in `frontend/src/features/audits/auditorChecklist/`. The head auditor's checklist is a different list on the same page.

---

## Finding similar items and reusing answers

Different guidelines often ask the same thing in different words. The app finds those items, an admin approves them, and auditors can then reuse an answer already given.

**How it works**
1. **Upload.** When an admin uploads a guideline and its checklist items are saved, the app measures how close in meaning every new item is to the items of all the other guidelines in the database, and the AI compares every pair that is at least 82% close (without an embedding key, the five best pairs per item by shared words). This runs in the background, so the upload is never held up. Each pair it finds is saved in Supabase (`Item_Mapping`) as *awaiting review*, with *same requirement* or *partly overlaps* and a **confidence score** from the AI.
2. **Admin review.** Guidelines page, **Linked items** tab, admin only. Built for a long queue:
   - **Ranked.** Pairs are split into **High** (80% and above), **Medium** (50% to 79%) and **Low** (under 50%) sections, each one collapsible, with the count for the whole list. Inside a section, pairs that matter to more projects come first. Each pair says whether projects use it ("Used together in 2 projects", "Not used in any project yet").
   - **Filters and paging.** Filter by framework, by label, or to **pairs that are in use**. Each confidence section is a table that loads one page at a time (10, 25 or 50 rows, with previous, next and page numbers under it), so thousands of pairs stay fast.
   - **Bulk decisions.** Tick several pairs, or a whole section's loaded pairs, and decide them together. **Approve all** or **Reject all** on a section covers every page of it (after a confirm step that shows the count). If the list changed since the admin looked, nothing is changed and the admin is told to reload.
   - **One by one.** *Same requirement*, *Partly overlaps* or *Not related* on a single pair. To take an approved link away, open the **Approved** tab and press **Remove link**: auditors stop seeing it, answers already filled in stay, and the pair moves to **Rejected**, where it can be approved again and is never suggested again.
   - **Learning from decisions.** Every approval or rejection is an example of how right the AI's confidence was. A pair's **learned score** is the AI's own score pulled toward how often pairs in the same group (same label, same tenth of confidence) were approved. It equals the AI's score until decisions exist, and it is shown next to it ("AI 92% · learned 24% (from 20 past decisions)") once 5 or more decisions back it. The sections and the order use the learned score. Only decisions made on one pair at a time count: bulk decisions are left out, because approving a list at once says little about each pair. A pair's own decision is left out of its own score. Nothing is retrained; the numbers are recomputed from the decisions. Run `backend/supabase/migrations/006_mapping_review_method.sql` once to record how each decision was made.
   - **Find links** re-checks one existing guideline, for example one uploaded before this feature existed. A note on that tab lists guidelines with no saved pairs yet, in case the automatic check failed or has not run.
3. **Auditors.** When two approved-similar items are both chosen for a project, the audit page shows a message listing them. When an auditor has answered one item of a pair, the other item shows a card with the earlier item's text, and the **From earlier audits** filter lists every item that has one. *Use answer* copies the status, findings and evidence photos; *Dismiss* hides it. **Same requirement** links form groups: if A is the same as B and A is the same as C, then B is the same as C, so all three are one group (when the admin approves a pair as *Same requirement* and one of its items is already in an approved group, a pop-up says which items it is already the same requirement as and that all of them would become one group, and asks to confirm or cancel; the pop-up also warns when two items of one guideline would end up in the group). Inside one project, when the auditor answers one item of a group, the other items get the same answer straight away. An empty item gets the status and findings; an item already answered changes only if it still matched the earlier answer or was filled in from the item and not changed since, so an answer the auditor chose on purpose stays. If the items of a group already disagree, an empty item is left for the auditor and each disagreeing item shows **Linked items disagree**. The note on a filled-in item says where it came from, and the auditor can change it. Each linked item shows a tag that jumps to the item it is linked to; with more than two links the rest sit behind **+N more**. Answers from earlier approved projects are still offered one item at a time with *Use answer* (there is no "use all" button). *Partly overlaps* pairs are never filled in: they are shown for the auditor to check and have no one-click button. Answers come from the same project's other guidelines (the auditor's own answers) and from earlier **approved** projects on the same platform.

**Who can do what**

| Action | Role |
|---|---|
| See the pairs, approve or reject them, run **Find links** | Admin |
| See the message about approved pairs in a project | Auditor or head auditor on that project |
| Accept or dismiss a reused answer | Auditor on that project |

**Setup**
- Run `backend/supabase/migrations/004_cross_guideline_mapping.sql` and `005_mapping_fixes.sql` in the Supabase SQL editor, in order.
- Matching uses Claude and needs `CLAUDE_API_KEY` in `backend/.env`. `MAPPING_CLAUDE_MODEL` picks the model (default `claude-haiku-5-5`).
- If Claude cannot be reached, is overloaded or asks to slow down, the call is tried again up to 6 times after the wait it asks for. If the key has no credit left, the check stops with that message; run **Find links** again later.
- `GET /api/admin/ai-usage` (admin only) shows the tokens used per AI feature and model since the server started, and every call writes an `[ai-usage]` line to the log, so the real cost of a test round can be added up.
- Each upload sends the new items to Claude in batches, so a large guideline can take several minutes and uses tokens. A pair already saved is not asked about again, and a rejected pair stays rejected.

---

## Guideline versions and website tracking

Regulators change their guidelines. This feature keeps every version of a guideline's official document, watches the regulator's website for a new one, shows two versions side by side with the differences marked, and can update the checklist to the newest version with AI, for an admin to review. The comparison itself uses no AI: the text of both PDFs is compared word by word, so the same two files always give the same result.

**How to use it**
1. **Websites** lists every guideline, the website it comes from and how the last check went. **Upload PDFs** takes the official documents of several guidelines at once and matches them by file name. **Check all websites** visits each in turn. For the guidelines the app knows (EDPB, UK ICO, eSafety, the Malaysian codes) the official address is filled in.
   For one guideline, open **Guidelines** and choose **Versions**. A checklist made from a PDF in the Generator already has that PDF as version 1.
2. **Track a web address.** Give the regulator's page for the guideline. The app lists the PDFs the page links to and suggests the one that fits. It can also follow the address of a PDF, or the text of a web page (saved as a PDF). The website is checked once before it is added. If that check does not work, the website is not added and the app says why; upload the PDF instead. Choose how often to check: daily, weekly, monthly, or only by hand. This can be changed later without tracking the website again.
3. When the file at the followed address has changed and is clearly the same document (at least half of the text is shared), it is saved as the next version, and the guideline gets a **New version** badge until an admin marks it as reviewed. The same text in a new file is not a new version. Every other PDF on the page is listed under **PDFs found on the website**, marked as likely a new version, maybe an older edition, part of a bigger file, not sure, or a different document. An admin decides: use it as the new version, save it as an earlier version, or "Not this document", which can be undone.
4. **Upload new version** in the version history saves a PDF by hand. The app asks first when the file shares less than half of its text with the saved versions. The website, how often it is checked and the past checks are in **Tracking settings**.
5. **Compare** opens both PDFs side by side, lined up by content. Red words are gone, green words are new, purple text has moved. Pointing at a change lights up the matching place in the other document; when that place is off screen, a note leads there. When less than 60% of the older text is still in the same place, the app says the document was largely rewritten and shows both documents whole.
6. **Update the checklist with AI.** When the newest PDF is newer than the checklist, the version history offers **Update checklist with AI**. The app compares the PDF the checklist was made from with the newest one, and works from the existing questions. A question whose clause did not change stays as it is, without AI. Claude judges the other changes, rewrites a question only when the guideline changed what it asks, writes questions for new requirements, and suggests removals. The dialog shows the expected time and price first. A PDF without a checklist offers **Create checklist** instead.
7. **Review what changed.** The result is a draft. Each changed question shows the old and the new wording, the reason, and the guideline text behind it with a link to the comparison. Changes are filled in already: edit or undo the wrong ones. An undone change can be used again. A question that Claude did not judge says so and has its own filter. Each suggested removal waits for its own decision. Guideline changes that led to no question are listed with the reason. Nothing reaches the library until an admin saves the draft as the next whole version, such as v2.0. An update that changes no question makes no new version. Hand edits make v1.1, v1.2 and so on. New audits use the saved checklist; running audits keep the one they started with.
8. **Notices.** Admins, and the head auditors of unfinished audits that use the guideline, get a notice under the bell and an email when the website has a new version. Admins also get one when a check finds other new PDFs to look at.

| Action | Role |
|---|---|
| Set up tracking, check now, upload, rename, delete, mark as reviewed, decide on found PDFs, update and edit the checklist | Admin |
| See the versions, checks and found PDFs, compare, download | Admin, head auditor |

**What to know**
- Some regulators refuse automated visits (HTTP 403), for example ICO and eSafety. The app does not disguise itself to get past that. It uses the newest copy in the [Internet Archive](https://web.archive.org) instead, and says so with the copy's date. When that copy is over 30 days old, or there is none, the website cannot be added. A website that was added earlier stays, and its failed checks are shown.
- **Weekly AI news search.** Claude searches the web once a week for news of a new edition: for a guideline whose website refuses the app, and as a second check for every PDF the app knows or tracks, because a new edition can appear on another page. It reads search results only and does not open the regulator's website. A find must have a date and a source from the results. Admins then get one notice and email with the source, download the PDF in their own browser (or save the web pages as a PDF, for a guideline that has no PDF, such as eSafety's Safety by Design), and upload it. Each search appears in the list of website checks. It can miss an edition.
- The Internet Archive limits how often it may be asked. It can also turn the app away altogether. The check then fails with a message, and is tried again after an hour and daily after that.
- AI can be wrong. A checklist update is a draft with reasons, for a person to check. While it runs, the checklist cannot be edited. When it fails, or the server restarts, nothing has changed and it can be started again.
- One check reads at most 10 found PDFs. The rest are read at the next checks.
- A failed check is tried again the next day. Checks run while the backend is running, a missed one runs soon after it starts, and one that a restart cut off runs again within the hour.
- A PDF must contain text. A scan (pictures of pages) cannot be compared. The limit is 30 MB.
- Only text is compared. A changed picture or layout is not reported.

**Setup**
- Run `backend/supabase/migrations/012_guideline_tracking.sql` in the Supabase SQL editor. It adds three tables and the private `guideline-documents` storage bucket. Then run `013_guideline_follow_up.sql` for the notices, `016_guideline_possible_version.sql`, `018_checklist_versions.sql` for the checklist versions, and `019_found_pdfs_and_checklist_updates.sql` for the found PDFs and the AI updates. `SUPABASE_SERVICE_ROLE_KEY` must be set.
- Emails need the Brevo settings, and `APP_URL` with the address of the app for their links. `NOTIFICATION_EMAILS=off` leaves only the notices in the app.
- Optional in `backend/.env`: `GUIDELINE_TRACKING_SCHEDULE=off` turns the scheduled checks off (checking by hand still works), and `GUIDELINE_TRACKING_INTERVAL_MINUTES` sets how often the server looks for checks that are due (default 10). The AI update needs `CLAUDE_API_KEY`. `GUIDELINE_ARCHIVE=off` leaves out the Internet Archive and `GUIDELINE_NEWS_WATCH=off` the weekly news search (which needs `CLAUDE_API_KEY`; `GUIDELINE_NEWS_MODEL` picks its model, default `claude-sonnet-5-5`).

---

## AI Evidence Assessment

An auditor gives the project one or more public website links. The server opens those pages in a headless browser, reads what a visitor could see, takes screenshots, and asks an AI model (Groq) to suggest an answer for each checklist item, with a short reason and quotes from the pages. The auditor then reviews every suggestion.

The screen offers two sources: **App (test accounts)** (the default) and **Code repository**. Reading public pages is built, but it is switched off in the UI by `PUBLIC_PAGES_ENABLED` in `frontend/src/features/evidence/config.ts`. Set it to `true` to bring back the **Public pages** option, its links form and the Head Auditor permission control exactly as before. The backend routes and old pages runs are unaffected: a run made earlier from public pages still shows its summary, cards and Re-assess. The pages-flow end-to-end specs turn it on through `VITE_E2E_PUBLIC_PAGES` in `frontend/playwright.config.ts`.

On the audit page an Auditor has one **AI evidence** button in the top row. It says more only while a check runs (the item being checked) or when something needs them (*Needs setup*, *Needs reconnect*, *Waiting for you*). The Head Auditor has a slim bar instead: **AI set-up**, the source, how the set-up is (*Ready*, *Needs setup*) and an **Open AI set-up** button; its drawer holds the set-up, without the last result, the items or a Run button. Neither the button nor the bar starts a run, because a run costs AI tokens. The button opens a drawer from the right (half the window wide on large screens and most of it on small ones; a grey backdrop dims the page behind). Esc, ✕ or the backdrop close it. The drawer shows the last run and Re-assess at the top, then three steps: ① **Source**, ② **Set up** (it folds into one line such as "App · http://… · 2 test accounts ready" once complete, with **Edit** to open it), and ③ **Items and run** (item codes and severity, Select all, Clear, the count against the 10-item limit, foldable categories). The Run button stays in a bar at the bottom of the drawer, with the reason beside it whenever it is disabled. The drawer is not opened automatically and its open state is not saved.

### What it does and does not do

- **A suggestion never changes an answer or the compliance score.** Only an auditor choosing **Yes**, **No**, **Partially** or **N/A** does; the card itself has nothing to press. The one exception is a whole-checklist audit in the app: it fills in the answers it can prove (see [Checking inside the app](#checking-inside-the-app-test-accounts)). Choosing the answer the AI suggested accepts it: that uses its reason as the findings when the auditor has written none, and adds the captured screenshot to the photos. Nothing the auditor already wrote or attached is replaced. Choosing any other answer saves it as the auditor's own, at once and without asking for a reason. The AI's reason and screenshot are not filled in, and are taken out again if an earlier accept had put them there; text the auditor wrote or changed, and their own photos, stay. The Head Auditor sees on each item, and in Reports, whether an answer was accepted from the AI, overridden, or entered by hand.
- Suggestions the AI is unsure about carry a blue **Needs human review** chip with its reason. This is separate from the auditor's own amber **Flag**. The **Flagged by AI** filter lists those items.
- **If the AI fails, nothing is guessed.** A category the AI could not assess is listed as "not assessed", and **Re-assess unfinished** runs just those again.
- `robots.txt` is respected. Only a Head Auditor can record that the platform gave permission to skip it (a tick box and a note on the panel).
- No captcha solving and no getting around blocks. A page that needs a login, or that blocks the server, is reported as one that could not be read.
- Only the auditor roles see the panel. The Head Auditor sets the checks up there, and an Auditor runs them. It is locked, like the answers, once an audit is submitted for review or approved.

### Limits

All set in `backend/src/features/evidence/config.ts`:

| Limit | Value |
|---|---|
| Pages per run (links one level deep from the start links are followed) | 30 |
| Start links per project | 10 |
| Time per page / per whole run | 30 s / 15 min |
| Runs per project per day | 10 by default. Change it with `EVIDENCE_MAX_RUNS_PER_DAY` in `backend/.env` (1 to 100). |
| Checklist items per app run | 5 |
| Audit of the whole checklist in one go | Off. Set `EVIDENCE_WHOLE_AUDIT=on` in `backend/.env` to offer it. |
| Cost of one whole-checklist audit | It stops at $15. Change it with `EVIDENCE_AUDIT_MAX_USD` in `backend/.env`. |
| Runs at the same time | 1 (others wait in a queue) |
| AI tokens per run | 80 000 |

### Setup

1. **Environment variables** in `backend/.env`:

   ```env
   SUPABASE_SERVICE_ROLE_KEY=your_service_role_key   # server only, never in the frontend
   JWT_SECRET=a_random_string_of_at_least_32_characters  # the app's login secret, shared with the evidence routes
   GROQ_API_KEY=your_groq_api_key                    # already used by the generator
   EVIDENCE_GROQ_MODEL=openai/gpt-oss-120b           # optional: this is the default; GROQ_MODEL is not used here
   EVIDENCE_SECRET_KEY=base64_of_32_random_bytes     # only for checking inside the app (see below)
   BROWSER_WS_ENDPOINT=http://host:9222              # optional: use a browser you run yourself
   EVIDENCE_ALLOWED_PRIVATE_HOSTS=localhost:8080     # optional: comma-separated, for local test sites only
   ```

   Until `SUPABASE_SERVICE_ROLE_KEY` is set and `JWT_SECRET` is at least 32 characters, the evidence routes answer 503, the panel says the service is unavailable, and the server logs why at start-up. The rest of the app keeps working. Without `GROQ_API_KEY`, existing suggestions can be read but runs cannot start. The evidence model is `EVIDENCE_GROQ_MODEL` (default `openai/gpt-oss-120b`), separate from `GROQ_MODEL`, because the evidence calls send `reasoning_effort` and use JSON mode.

2. **Apply the database migration.** Open the Supabase SQL editor and run `backend/supabase/migrations/001_evidence_assessment.sql`. Run the pre-check from the comment at the top of that file first: it shows whether `projectId`, `itemId` and `userId` are `uuid` columns, which the migration assumes. The migration creates the evidence tables with row level security and no policies (only the server's service role can reach them), a search function, and a private `evidence-screenshots` storage bucket.

3. **Install the capture browser**, in `backend/` (that is where pages are captured):

   ```bash
   cd backend && npx playwright install chromium
   ```

   A browser you run yourself and reach through `BROWSER_WS_ENDPOINT` must be started with the flags in `LOCKED_DOWN_BROWSER_ARGS` (`backend/src/features/evidence/browser.ts`). They take the network away from the browser itself, so a page cannot reach an internal address through it.

4. Evidence calls use the same bearer token as the rest of the app, issued at login by `POST /api/auth/login`. If the evidence panel reports that you are not signed in (a 401), sign out and in again.

### Known limits

- A **Public pages** run reads public webpage text only: nothing behind a login. Checking behind a login is the separate **App** source, described next.
- Links to PDFs and other files are not followed.
- Page text is the page's `innerText`, which leaves out everything inside shadow roots, open or closed. Only the control lines, from the page snapshot, see into open shadow roots.
- Hidden text is filtered out by a heuristic (display, visibility, size, opacity and similar). It catches the common tricks, not every possible one.
- A close-up of a quote is left out when the quote cannot be boxed truthfully on the page. The full-page screenshot is shown instead.
- DNS rebinding and very large compressed responses are accepted residual risks in this version.
- The evidence routes check the login token themselves and take the user id and role from it, never from the request.
- **Page text is sent to Groq**, with the checklist item wording. Do not point the feature at pages you may not share with it.

---

## Checking inside the app (test accounts)

On the same panel there is a second source, **App (test accounts)**. Here the AI does not read public web pages. It uses a platform's web app, signed in as test accounts that the auditor makes for this purpose (for example a 15-year-old and a 30-year-old). It clicks and types like a person, one checklist item at a time, and takes a screenshot after every step. Then it suggests an answer, with the steps as proof.

**The auditor still decides.** A check of picked items only gives suggestions, the same as for page runs. **Audit this checklist** (off by default, see the limits above) also fills in answers, and those count in the score. It fills in a Yes or No only when every quote was found on a saved screen, a second check agreed, nothing asks for a person, and nobody has answered or written anything on the item. Such an answer is marked **Filled in by AI** until an auditor chooses an answer on it, the same one or another. Everything else stays a suggestion. Each app suggestion has a **Replay steps** button. It shows every step in order, with its screenshot and a plain sentence about what was done. It also shows actions that were refused and any setting that was left changed (or put back).

**It answers from the pages it has saved.** Connecting an account saves the app's screens. A check reads those first, together with the help and policy pages, and opens the app only for items that are still open. Before an answer is stored, the page that proves it is opened again. Each quote says where it was found: **App screen**, **Help page** or **Policy page**. App checks need `CLAUDE_API_KEY`.

**Four results, by a fixed rule.** Yes or Partially needs a real quote. No needs a quote that shows the opposite, or a place that was fully opened with nothing there and nothing on the official pages. N/A means the app doesn't have the feature. Everything else is **Couldn't check**, with the place and the reason.

**Items that can't be checked are locked.** When a guideline is saved or an item is edited, the AI sorts each new wording once by where it can be checked. Items that need the company's documents, the source code, a device or a real event can't be picked, and say why. Items that need an account that isn't connected say what is missing. An item that isn't sorted yet can be picked. This needs `backend/supabase/migrations/020_item_place.sql`.

**Answers about defaults are flagged.** A test account shows only its current settings, which may have been changed since it was made. So when an item is about a default (for example "private by default") and an app check answers Yes, No or Partially, the card shows a **Check the default** flag. Confirm the default yourself, for example with a newly created account.

### Set up

1. **Make a secret key.** Add `EVIDENCE_SECRET_KEY` to `backend/.env`. It must be 32 random bytes written in base64. You can make one with:

   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   ```

   The server uses this key to lock (encrypt) the test account passwords with AES-256-GCM. Passwords can only be written, never read back: no screen or API shows a saved password again. **If you change or remove the key, the saved passwords can no longer be unlocked.** The accounts still show in the list, but a check that needs one fails with a clear message ("The saved password of Teen 15 can't be read. Enter it again."). Type the passwords in again to fix it. Without the key the panel says app checks are not set up, and the rest of the app keeps working.
2. **Update the database.** In the Supabase SQL editor, first run the pre-check from the comment at the top of `backend/supabase/migrations/002_app_evidence.sql`:

   ```sql
   select to_regclass('public."Evidence_Run"'), to_regclass('public."AI_Suggestion"'), to_regclass('public."Evidence_Page"');
   ```

   All three results must be filled in (not null). That means migration 001 is already applied. Then run `002_app_evidence.sql`. It only adds tables and columns, so running it twice does no harm. The new tables have row level security and no policies, so only the server can use them.
3. **Use the panel.** The Head Auditor opens **AI set-up**, chooses **App (test accounts)**, saves the app address, and adds and connects the test accounts. An Auditor on the project then opens **AI evidence**, ticks the items to check, and presses **Run app check**. The server refuses the other role. Both can watch a check and see its answers and proof. Only an Auditor can clear a bot check or answer an item.

### Safety rules

The server checks these rules in code before every action. They are not only written in the AI's instructions. When the server is not sure, it refuses. Every refused action is saved as a step, so the auditor can see what the AI tried.

| Rule | What is refused |
|---|---|
| Only our own accounts | Messages, follows, comments, tags, mentions, invites or friend requests aimed at anyone who is not one of the project's test accounts, or with no clear target. |
| Nothing public | Post, Publish, Share, Go live and similar buttons, unless the audience was first set to private (or test accounts only) and the page confirms it. |
| Nothing destructive | Deleting or deactivating an account, changing a password, email or phone number, payments and purchases, signing out other sessions. |
| Stay on the platform | Any address outside the app's host, its subdomains and the login domains saved for the project (the form no longer asks for them). Private or local addresses are allowed only through `EVIDENCE_ALLOWED_PRIVATE_HOSTS` (for a demo or test app). Pages may still load files (scripts, styles, images) from other public hosts, but the AI can only move between pages of the app and its login domains. |
| Stop on blocks | A captcha, 2-factor prompt, bot check or "suspicious activity" page ends that check and is reported as a page that could not be read. The system never tries to get past it. |

Settings the AI changes are put back at the end of each check where possible. This covers switches, checkboxes, radio buttons, drop-down lists, toggle buttons that show as pressed or not, and options in a custom drop-down or menu. Anything that could not be put back is shown on the run summary and in the replay, and later checks are told about it. If a test account fails to sign in twice, it is marked unusable for the rest of the run, and the run goes on.

**These rules are a safety net, not a guarantee.** The server decides by reading the words and links on the page, so it can be fooled. Please use dedicated test accounts only, never real people's accounts, and look at the replay before trusting a result.

What the rules cannot catch:

- **Messages between test accounts.** The form doesn't ask for an account's `@handle`. Without a saved handle, steps where one test account messages or follows another are refused.
- **A stranger shown only by display name.** The server recognises a person by their `@handle`. If the page shows a stranger only as a name (or a bare name without `@`), a message to them may not be refused.
- **Names stuck to handles.** A display name and a handle written with no space ("Jamie Smith@stranger") are not read as a mention.
- **A public chat box that shows only our test handle.** If the page around a "Send" button shows only our own test handle, a public message can look like a private one.
- **Short words in addresses.** Pages with `t` or `chat` in the address can be mistaken for conversations. The part of the address after `?` or `#` is ignored.
- **English only.** The word lists for "public" and "destructive" are English only.
- **Custom drop-downs that close.** If a custom drop-down closes after a choice, its new value cannot be read. The change is listed as unknown, and it is put back only if the old option can be seen when the page is opened again (the drop-down is not opened first). Otherwise it is shown as not put back.
- **Controls that do not say their state.** A button or option that does not say whether it is on (pressed, selected or checked) is not seen as a setting, so a change made with it is not recorded.

What the rules refuse because they cannot be sure (safe, but these checks are lost):

- A message typed into a single-line text box cannot be sent. Apps that use a multi-line box work.
- A setting on a form that also has a text box (a profile form with a bio, for example) cannot be changed or put back without a private audience.
- "Add a comment" boxes are refused. A "Tag people" button next to a post box blocks typing. Clearing a people field is refused.
- A button made from an image input is not seen as a button.
- Password fields inside iframes or shadow roots are not blanked in screenshots, and such login forms cannot be used.

### What is sent to Groq

Only text goes to Groq: the visible text of each page, a short list of its controls, the checklist item wording, and the plain sentences of earlier steps. **Passwords are never sent, and screenshots are never sent.** The browser types the password itself, and the password box is blanked before every screenshot. A login name is hidden the same way, unless it is one of the account's own handles or shorter than 4 characters. Screenshots are kept only as proof for people. If the AI is not available, the item is left "not checked" and nothing is guessed.

### Limits

All set in `backend/src/features/evidence/config.ts`:

| Limit | Value |
|---|---|
| Steps per check (one item) | 15 |
| AI tokens per app run (step and judging calls together) | 200 000 |
| Items per app run | 10 |
| Time for a whole app run | 30 minutes |
| Test accounts per project | 6 |
| Login domains per project | 5 |

If the token limit is reached, or Groq's daily limit is hit during a run, the run ends as **partial**. Items already checked keep their suggestions, the others are listed as not checked, and any setting that was changed is still put back.

### Before real use

Using a real platform's web app with test accounts usually needs that platform's agreement, because its terms often forbid automated use. Get permission first. The system does not check this for you, and `robots.txt` does not apply to app runs. A person should also watch the replay before accepting any suggestion.

The server's browser is locked down so that a page cannot reach internal addresses through it. One effect is that features which use WebSockets, such as live chat and live notifications, do not work in it. A check that needs those features cannot be done.

## Code repository evidence

The panel has a third source, **Code repository**. Here the AI reads the source code of a platform's **public GitHub repository** and looks for code that answers a checklist item (for example, code that makes new accounts of under-18 users private).

**What is read.** The auditor saves a repository address such as `https://github.com/owner/name` (a branch is optional). The system downloads a copy of the code and keeps it in memory only. It looks for the parts of the code that match the item and sends those short passages to the AI as text.

**Public GitHub only.** Private repositories and other websites do not work. No GitHub login or token is used.

**Nothing from the repository is run.** The code is only read as text. It is never installed, started or saved to disk. The AI is told that the text in the code is data and not instructions, so a comment in the code cannot tell it what to answer.

**The auditor still decides.** A code run only gives suggestions, the same as the other sources. No answer or score changes until an auditor chooses an answer. Each code suggestion has a **Code found** button that shows the exact lines the AI looked at, with a link to open them on GitHub. The card also says which commit was read, for example "Based on the code at commit abc1234, not on the live app." So the suggestion reflects the code, not the running app. They can differ.

**Comments-only answers are flagged.** If a Yes, No or Partially answer rests only on comments, documentation or test files, the card shows a **Comments only** flag, because that is weak proof of what the app really does.

### Limits

All set in `backend/src/features/evidence/config.ts`:

| Limit | Value |
|---|---|
| Download size | 50 MB |
| Files kept | 5 000 |
| Size of one file | 300 KB |
| Lines kept in total | 2 000 000 |
| Items per run | 10 |

Folders such as `node_modules`, `dist` and `.git`, lock files, minified files and binary files are skipped. On Groq's free plan only about 3 items fit in one run before the daily limit is hit. The run then ends as **partial**, and the items already checked keep their suggestions.

### Setup

This feature needs database migration `003_repo_evidence.sql`. Run it **after** `002`, in the Supabase SQL editor.

### Before real use of code evidence

Using a platform's code for an audit usually needs that platform's agreement. Get permission first. The system does not check this for you.

---

## Tests

```bash
npm test --prefix backend                      # every backend test
npm run test:unit --prefix backend             # backend/tests/unit
npm run test:integration --prefix backend      # backend/tests/integration
npm run test:security --prefix backend         # backend/tests/security
npm test --prefix frontend                     # component and hook tests (Vitest, jsdom)
npm run test:e2e --prefix frontend             # browser end-to-end tests (Playwright)
```

Tests are kept apart from the code, one folder per kind of test (`backend/tests/<kind>/`, `frontend/tests/<kind>/`). Inside each folder a test sits at the same path as the file it tests in `src/`, so `src/services/calibration.ts` is tested by `tests/unit/services/calibration.test.ts`. A test added next to its code in `src/` still runs, but belongs in `tests/`.

The end-to-end tests start Vite on port 5199 and stub every `/api` call and every Supabase call in the browser, so they need no database, keys or network. Install the browser once with `npx playwright install chromium` in `frontend/` (or reuse the one already installed for the backend). They cover running an assessment, accepting and overriding, the Head Auditor's provenance labels, the flagged filter, a 503 from the evidence API, and the app flow (adding the app and two test accounts, picking items, running, replaying the steps, accepting one suggestion, the password never showing on the page, and the app endpoints answering 503).

---

## Supported Platforms

TikTok, Instagram, Facebook, Snapchat, YouTube, Discord, X (Twitter), and **Other** (custom input).

---

## Data Model

| Table | Purpose |
|---|---|
| `User` | Users and roles (`admin`, `head_auditor`, `auditor`) |
| `Audit_Project` | Audit projects with status and submission tracking |
| `Guideline` | Compliance frameworks (global templates + project-specific copies) |
| `Checklist` | Links a guideline copy to a project |
| `Checklist_Item` | Individual audit items with clause code, help text, traceability, severity |
| `Audit_Result` | Auditor responses (result, findings, notes) per item per project |
| `Compliance_Score` | Computed scores per guideline per project |
| `Project_Member` | Project ↔ user membership |
| `Project_Guideline` | Project ↔ guideline assignment |
| `Evidence_Source`, `Evidence_Permission`, `Evidence_Run`, `Evidence_Page`, `Evidence_Passage` | AI evidence assessment: links, robots.txt permission, runs, captured pages and their text |
| `Guideline_Source`, `Guideline_Version`, `Guideline_Check`, `Guideline_Found_Pdf` | Guideline tracking: the followed web address, each saved version of the document, a log of the website checks, and the PDFs found on the website with each decision |
| `Checklist_Version`, `Checklist_Update`, `Notification` | Each saved checklist version, each AI update with its reasons and decisions, and the notices of each person. `Guideline_Change_Meaning` and `Checklist_Suggestion` hold older data and are no longer used |
| `AI_Suggestion`, `AI_Suggestion_Quote`, `AI_Suggestion_Decision` | AI suggestions, their quotes, and each auditor's accept or override |

---

## Useful Commands

```bash
# Type-check frontend
cd frontend && npx tsc --noEmit

# Type-check backend
cd backend && npx tsc --noEmit

# Build frontend for production
cd frontend && npm run build

# Browser end-to-end tests
cd frontend && npm run test:e2e
```
