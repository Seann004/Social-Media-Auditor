# Assign work and see each auditor's results: design

Date: 2 January 2027. Status: the first draft was approved on 2 January 2027; the changes listed at the end came after it and wait for approval with the plan. Nothing is built.

## Why

The head auditor needs to know the result of each auditor. Today every auditor is added to a whole project and sees every item, and their answers are only shown mixed together. The head auditor also wants to decide which guidelines and checklist items are audited, and who audits them.

## Goals

- In one place, the head auditor sets which items of each guideline are audited and who does each one.
- An auditor sees, answers and submits only their own items.
- The head auditor can open any auditor and see their answers, findings, notes, evidence, progress and score.
- Two or more auditors can do the same item, so that their answers can be compared.

## Not in this work

- Head auditors answering items themselves.
- Due dates per auditor.
- New emails or bell notices. The existing email when someone is added to a project stays.
- Changes to the printed report or a download of one auditor's results.
- Changes to how the AI checks items. What happens to its answers does change; see "The AI only suggests".

## What would make it a failure

- An existing project changes its score, progress or submitting without anyone dividing its work. The one exception is the change under "The AI only suggests".
- An answer is lost because an assignment changed.
- An AI-filled answer is shown as an auditor's work.

## Approaches

1. **By section, with changes for single items (chosen by the user).** Tick who does each section, and change single items where needed. Quick to set up, and repeated work only where wanted. It needs new saved data and changes to submitting.
2. **Everyone does everything, plus a results page.** The least to build and the most to compare, but each auditor repeats the whole checklist.
3. **Item by item.** The most exact, but slow to set up on a long checklist.

## Design

Decided by the user: approach 1, and a results view for each auditor. Everything else below is a proposal.

### Undivided and divided projects

Each project records whether its work is divided. Existing and new projects start undivided, where everyone does everything and submitting works exactly as today. The first save in Assign work makes the project divided. It can't be made undivided again, but the head auditor can tick every auditor everywhere.

The first time the tab opens, every current auditor is ticked for every item.

### Assign work (new tab, head auditor only)

```
Assign work                                     Ali   Mei   Sara
UK Children's Code
[x] 1.1 Privacy by default        3 items       [x]   [ ]   [ ]
[x] 2.1 Reporting and safety      3 items       [x]   [x]   [ ]
    [x] R-2 Parents can link...                 [x]   [x]   [x]
    [ ] R-3 Report button...      off
[x] 3.1 Age checks                5 items       [ ]   [ ]   [ ]   Nobody assigned
                                                       [Save]
```

- Items are grouped by guideline and then section. A section opens to show its items.
- The left tick says whether the section or item is audited. Switching a single item off is new. It keeps the item and its answers, and can be undone.
- The ticks under each name say who does it. A section tick sets all its items that are on. A section with a mix shows a partly filled tick.
- Assignments are saved for each item; the section tick is only a shortcut.
- Nothing is written until Save. Before saving, a confirmation lists the effects: answers that will stop counting, and submitted parts that will reopen.
- Adding and removing guidelines stays in the Guidelines tab, with a link to it from here. The section checkboxes in the Checklist sidebar stay, and are the same switch.
- On a phone, each section becomes a card with the auditors listed under it.

Rules in a divided project:

| Case | What happens |
|---|---|
| A new item is added to a section | It goes to the auditors who hold every other item of that section that is on. If there are none, nobody has it |
| A new guideline or auditor is added | Nothing is assigned until the head auditor does it |
| An assignment is removed after the auditor answered | The answer is kept but no longer counts. It counts again if the item is given back |
| An auditor is removed from the project | The same, for all their items. Not possible while the project is waiting for review or approved |
| An item is given to someone who already submitted | Their part reopens |
| Any other change leaves a submitted part with an unanswered item | That part reopens too |
| The project is waiting for review or approved | Assignments can't be changed |

### The auditor's side (divided project)

- The auditor sees only their own items, and progress counts only those. The server refuses answers, findings, evidence and accepted AI suggestions for other items.
- Linked items ("same requirement") are filled in only where that auditor holds the linked item too.
- On a shared item, an auditor sees that others also do it, but not their answers, until the project is approved. This stays so after a rejection, so that the agreement score is independent in every round. The server leaves those answers out.
- Until approval, the auditor's project, dashboard and report pages show the score and progress of their own part, and not the project score, the agreement or the head auditor's final answers. After approval they see the full report, as today.

### Submitting (divided project)

- Each auditor submits their own part, which locks only their answers.
- A part can be submitted when each of its items has an answer. "Flagged for review" counts as an answer. An answer the AI filled in before this change doesn't count: each auditor must keep or change it.
- When all parts are in and no item that is on is unassigned, the project moves to review. This is checked after a part is submitted and after assignments are saved. An auditor with no items has no part.
- Otherwise the head auditor sees what is missing, such as "Waiting for Mei, 5 items nobody is assigned to".
- Disagreements don't block submitting. The head auditor settles them, as now, before approving.
- Rejecting asks whose part goes back, with everyone ticked at first. Only those parts reopen; the remarks are shown as today.

### The AI only suggests (all projects, decided by the user)

The whole-checklist audit still runs by itself and shows a suggested answer with its evidence for each item. It no longer fills in answers: an item stays unanswered until an auditor accepts the suggestion or chooses an answer. Answers the AI filled in before this change stay as they are, marked as the AI's, until an auditor keeps or changes them.

Today, accepting or overriding a suggestion writes the result to every auditor's answer on that item, and accepting also merges their findings. Each auditor's own result is then lost. From now on it changes only the answer of the auditor who used the suggestion.

This also applies to undivided projects, where two auditors can now show as disagreeing on an item that was silently made equal before. Answers that were overwritten earlier can't be recovered or told apart.

### The head auditor's final answers (divided project)

A final answer stops counting when an auditor on that item changes their answer, or someone is added to the item, after it was given. The item is then marked "Look again" with the earlier final answer and note shown, and the project can't be approved until it is settled.

### Results (new tab, head auditor only)

Works for undivided projects too, where every item counts as assigned to each auditor.

```
Auditor   Done   Compliant  Partly  Non-compliant  N/A   Score   Agreement   Status
Ali       6/6    3          1       1              1     70%     0.62        Submitted
Mei       2/3    1          0       1              0     50%     0.62        In progress
```

- The score uses the same formula as the project score, over that auditor's own counted answers.
- Agreement is the existing measure, over the items that auditor shares with others. It shows "n/a" when there are none.
- Opening an auditor lists their items by section with the answer, findings, notes and evidence pictures. It can be filtered by guideline and by answer, and is read-only.
- On a shared item, the other auditors' answers are shown beside it, with the head auditor's final answer if there is one.
- Answers the AI filled in before this change are never counted as an auditor's, including the head auditor's. They are shown on a line of their own, only when there are any.
- Someone removed from the project who has answers is listed under "No longer on this project". Their answers can be read.

On the Checklist tab, the head auditor also sees who answered when there is only one answer, and who added each evidence picture.

### Scoring

Only answers from auditors currently assigned to the item count. This must be the same wherever results are combined: project summary, compliance scores, agreement, reports and the audit page. Undivided projects count as today.

## Constraints

- One hand-run database migration, number 022, which only adds: the divided mark, a table of item assignments, and each auditor's submitted part. It must be safe to run twice.
- Switching an item off uses the existing "deactivated" mark on its category, so that everything which already leaves out switched-off sections also leaves out the item. Ticking a section on switches all its items on.
- The website may go live before the server. Against an older server, the two new tabs are hidden and all else works as now.
- New screens go in their own files; the audit page is already 2,885 lines.
- The design follows `DESIGN.md`, which has one light theme and no dark mode.

## What real projects show

Read-only counts on 2 January 2027, over 32 projects, many of which look like tests. 19 have one auditor, 5 have two or more, 8 have none. 17 items in 2 projects were answered by more than one person. 22 of 338 answers have findings. The largest checklist has 187 items. So:

- a project with one auditor must need no setup;
- Assign work needs a message for a project with no auditors, with a way to add one;
- Results must read well with no findings and with 187 items.

## Changes after the first draft

1. The AI only suggests. It no longer fills in answers, and using a suggestion changes only that auditor's answer.
2. Others' answers stay hidden until approval, not only until review, and auditors see their own score until then.
3. Any change that leaves a gap in a submitted part reopens it.
4. Final answers stop counting when the answers behind them change.
5. An auditor can't be removed while the project is waiting for review or approved.

6. After it went live, the user moved every on/off switch to the Checklist tab, which now also turns single items off and on. Assign work only says who does what, and lists only the items that are on. This replaces the left tick above.

## Left to the builder

Names of tables and routes, the order of work, loading and empty states, and the exact wording.
