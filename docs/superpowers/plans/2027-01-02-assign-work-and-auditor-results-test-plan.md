# Test plan: assign work, and see each auditor's result

## Context

You approved the plan for this feature. This lists everything that will be tested, before any code is written. Approving it starts the build.

Build plan: `docs/superpowers/plans/2027-01-02-assign-work-and-auditor-results.md`

**Three additions since you approved the plan**
1. Another session is finishing "the head auditor sets up AI checks, auditors run them". I start from its finished branch, so nothing is merged twice.
2. In a divided project, an AI check started by an auditor covers only their own items. This also changes `autoAuditStart.ts` and `runStart.ts`.
3. The AI panel hides what another auditor decided on a shared item until approval. This also changes `views.ts`.

**Test data, for every test below.** Nothing touches your live database, and no paid AI is used.
- Unit, integration and screen tests use made-up data in memory, gone when the test ends.
- The database change is tried on a throwaway Postgres in Docker on this computer, deleted afterwards.
- The browser check runs the real website and server on this computer with in-memory data. It uses invented people, because your real account isn't in that data.

Types: **unit** = one rule alone. **Integration** = a real request to the server. **Screen** = one part of the page. **End-to-end** = the whole page in a browser.

## 1. The AI only suggests

| Tested | Type | Expected |
|---|---|---|
| Ali accepts a suggestion on an item Mei also answered | Unit | Ali's answer changes. Mei's answer, findings, notes and pictures stay |
| Ali overrides a suggestion on that item | Unit | The same |
| Ali accepts with no findings of his own | Unit | He gets the AI's reason, never Mei's text |
| Ali accepts with findings he typed | Unit | His text stays |
| Saving fails halfway | Unit | He sees an error and can try again |
| A whole-checklist audit ends with proven answers | Unit | Suggestions are stored, no item is answered |
| The notice when an audit ends | Unit | Says how many suggestions there are, nothing about filled-in answers |
| An older audit that did fill in answers | Unit | Still opens and shows its counts |
| An answer the AI filled in earlier | Screen | Still marked as the AI's, and can be kept or changed |
| The text on the AI bar | Screen | Says that the AI only suggests |

## 2. Assign work

**The database change** (unit, reading the file; then on the throwaway Postgres)
- It runs twice without an error, and existing rows stay as they were.
- Every existing project ends up undivided.
- Only the server can reach the new tables and function.
- Saving is refused when the project is locked, when someone saved meanwhile, for an item of another project, and for a person who isn't an auditor on it. Nothing is written then.
- A failure halfway leaves everything as it was.
- Deleting an item, a project or a person removes their assignments.

**The rules** (unit)
- Undivided: every answer counts.
- Divided: only answers from assigned auditors count, and never the AI's.
- Taking an item away stops that answer counting; giving it back makes it count again.
- Giving an item to someone who submitted reopens their part. Taking one away doesn't.
- Adding a second auditor marks the head auditor's final answer "Look again".
- A new item goes to those who have the whole section; to nobody when the section is split, or has no other item.
- Items nobody has are counted. Items that are off are not.

**The server** (integration)
- The head auditor can read, preview and save. An auditor, a stranger and another head auditor can't.
- Opening the tab changes nothing. The first save divides the project.
- Preview lists the effects and writes nothing.
- Saving from an old tab is refused with "Someone changed the work meanwhile. Reload to see it."
- Saving is refused while the project is waiting for review or approved.
- One item can be switched off and on again, and its answers come back.
- Switching a section off and on keeps who does it.
- Adding a guideline or an auditor assigns nothing.
- An auditor can't be removed while the project is waiting for review or approved, one at a time or through the list. Otherwise they can, and their answers are kept.
- A wrong or empty request is refused with a clear sentence.
- Without the database change, the server says the feature isn't available and all else works.

**The tab** (screen)
- Items are grouped by guideline and section, with the right ticks: all, some or none.
- Ticking a section ticks its items that are on. A single item can differ.
- "Nobody assigned" appears and goes away.
- The confirmation lists the effects. With none, it saves straight away.
- A refused save keeps the ticks as chosen.
- A project with no auditors says to add one, and offers it.
- A locked project can be read but not changed.
- Auditors never see the tab, and nobody does on an older server.

## 3. Each auditor does and submits their own part

**Own items only** (integration)
- An auditor gets only their items. An undivided project gives every item, as today.
- Answer, findings, picture and accepted suggestion on someone else's item: each refused with "This item is not assigned to you any more."
- The same four after submitting: each refused, saying to ask the head auditor.
- On a shared item, the other's answer, findings, notes, pictures and AI decision are not sent before review, during review, or after a rejection. They are sent after approval.
- The head auditor always gets everything.
- An AI check covers only the auditor's items, whether whole, chosen or "what is left". Naming another item is refused.

**Linked items** (unit)
- Answering fills in a linked item the auditor also has. One that someone else has stays untouched, both when answering and when catching up on opening the page.

**Final answers** (unit)
- A changed answer marks the final answer "Look again". Editing only a note doesn't. Settling it again clears the mark.

**Submitting** (unit, and integration for the requests)
- Refused with an item unanswered, and with an old AI answer nobody kept.
- Accepted with an item flagged for review, and with a disagreement.
- Refused for someone with no items.
- Not the last part: the project stays open and says who is missing.
- The last part: the project moves to review.
- The last part with items nobody has: it waits. Assigning and answering them, or switching them off, moves it on.
- Submitting twice: nothing changes the second time.
- Two auditors submitting last at the same moment: it moves to review once.
- Undivided: one Submit for everyone, as today.

**Review** (unit)
- Sending back one part reopens only that one. Sending back all reopens all. Choosing nobody is refused.
- Approving is refused with an unanswered, disputed, flagged or "Look again" item, and accepted otherwise.

**Scores** (unit)
- Your example gives Ali 70% and Mei 50%.
- An answer that doesn't count changes no score on the project, compliance, agreement or report figures.
- An auditor gets their own score until approval, then the project's.
- An undivided project gives the same numbers as before.

**The pages** (screen)
- Submitting locks only your own answers.
- A shared item says "Also done by another auditor", without their answer.
- A refused save keeps what was typed.
- Someone with no items sees a message and no Submit button.
- The head auditor sees who is missing, chooses whose part goes back, and sees "Look again".
- Dashboard, Projects and Reports say "Your part" beside an auditor's own score.

## 4. Results

**Figures** (unit): items done, each type of answer, score, agreement and status for each auditor; "n/a" with no answers or no shared items; old AI answers on their own line; someone removed from the project listed apart; an undivided project.

**The server** (integration): only the project's head auditor can read it.

**The tab** (screen)
- The table shows the figures. Opening an auditor shows answers, findings, notes and pictures by section.
- Filters by guideline and by answer, and a message when nothing matches.
- A shared item shows the other answers and the final answer.
- It reads well with no findings and no notes.
- Nothing can be edited.
- On the Checklist tab, a single answer and each picture show whose they are.
- A failed load says so and offers to try again.

## 5. The whole flow

**End-to-end, kept as a test**, at phone, tablet and desktop width: assign, answer, submit, send back, approve, open Results.

**By hand in the browser**
1. One head auditor and two auditors go through all of it, including a shared item, a disagreement and one part sent back.
2. A project with one auditor that is never divided works as before.
3. A checklist of 187 items stays quick to use.
4. The new website against the old server: no new tabs, everything else works.

**Before a pull request, once:** all server and website tests, run in parallel parts, plus a security check of the new requests. Until then I run only the tests each change affects.

## Not tested on their own

- `types.ts` and `index.ts` files: no logic.
- `GuidelineBlock`, `SectionRow`, `ItemRow`, `AuditorTicks`, `AuditorTable`, `AuditorDetail`, `AnswerCard`, `ResultFilters`, `PartStatus`, `WaitingFor`, `SendBackChoice`, `SaveChangesDialog`: tested through the tab or page that shows them.
- `api.ts` files and `memoryWork.ts` (a test helper): covered by the tests that use them.
- Real AI answers: how the AI checks an item doesn't change, and a run costs money.
- The live database: you run the change there yourself. I then check it by reading only.
