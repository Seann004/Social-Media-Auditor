# Test plan: guideline tracking, Compare page and checklist update with AI

## Context
You approved the plan for the 11 points. This is the list of tests I write before the code. Each test must fail first and pass once its part is built. Nothing is built until you approve this list.

**One correction to the approved plan.** I wrote that a single hand-typed question is enough to get v2.0 today. That is only true for a guideline that has no checklist yet. Other hand edits already stay v1.x. So the change is smaller: a first hand-typed checklist starts at v1.0.

**Two details I added while writing the code plan:**
- During the review of an AI update you can still edit questions by hand. The checklist is locked only while the AI is running.
- A checklist update must be saved or discarded before the next one can start.

## How to read this
- **Unit** = one function or one page part alone. **Integration** = the server's real addresses with a pretend database. **End to end** = a real browser on the whole website.
- **Test data:** all tests use a pretend database in memory, a pretend regulator website and a pretend Claude. They make their own data and lose it when the test ends. No test touches your real database, a real website or the paid Claude key.
- Where a test needs a person, it uses a pretend admin or head auditor that exists only inside that test.

---

## Part A: Compare page

### A1. Find a passage anywhere
**Finding a passage (`createPassageIndex`, `findPassage`): unit, because it is pure text work**

| Case | Expected |
|---|---|
| The same passage stands elsewhere | Found |
| The passage was reworded, with half or more of its phrases kept | Found |
| Less than half of the phrases kept | Not found |
| The same sentence stands in several places | The copy with the same text around it is chosen |
| Two old passages match one new passage | Only one of them gets it |
| Very short sentence | Not matched |
| Empty document | Not found, no crash |

**The comparison (`compareDocuments`, `findMoves`, `movedDraft`, `reworded`, `versionShelf.compare`): unit**

| Case | Expected |
|---|---|
| A passage gone in one place and reworded in another | One "moved" change with its changed words |
| A passage moved word for word | "Moved", as today |
| Text really removed or really new | Still "removed" or "added" |
| Two identical documents | No changes, 100% in place |
| Two unrelated documents | Close to 0% in place |
| After joining two changes into one | The side-by-side rows still line up |

### A2. Highlight both sides, no side bar
**The comparison address (`addCompareRoutes`, `createTrackingRouter`): integration, because it checks roles and the answer**

| Case | Expected |
|---|---|
| Admin or head auditor asks | Gets the comparison |
| Auditor asks | Refused |
| Unknown version | "Does not exist" message |
| No version given | "Choose two versions" message |
| Any answer | No old AI judgements in it |

**The line about the change and the order (`changeLine`, `readingOrder`): unit**

| Case | Expected |
|---|---|
| Reworded, new, gone, moved, moved and reworded | Each has its own sentence with its pages |
| Changes in mixed order | Sorted in reading order, removed text at its old place |

**Coloured marks (`marksOf`, `wordBoxes`, `sentenceBoxes`, `markColour`, `caretColour`, `barColour`, `PageMarks`, `Highlight`, `Caret`, `MarginBars`): unit**

| Case | Expected |
|---|---|
| Changed words inside a moved passage | Coloured |
| Pointing at a change | Reported with its number |
| Leaving it | Highlight goes away |

**The page (`ComparePage`, `CompareView`, `SideSection`, `SideTitle`, `CompareToolbar`, `LinedUpPane`, `Rows`, `GapFill`, `PageSlice`, `PdfPage`, `PdfPane`, `DocumentPane`, `ChangeStepper`, `ChangeText`, `useLinedUpView`, `useComparison`, `matchingPlace`): unit, with the page drawn in a pretend browser**

| Case | Expected |
|---|---|
| Point at the older side | The newer side lights up |
| Point at the newer side | The older side lights up |
| Point at added text | The place where it would go lights up |
| The match is off screen | "On page 12. Click to go there" shows |
| Click that note | Jumps there |
| Click a change | It stays selected after leaving it |
| Next and previous arrows | Go through all changes in reading order |
| First and last change | The arrow that leads nowhere is off |
| On a phone: tap a change | Offers to show it in the other document |
| While loading | "Comparing..." above the documents |
| Loading failed | Message with "Try again", which works |
| No wording changed | "The wording is the same" |
| A link to one change | Opens at that change |
| That change is gone | Opens at its page |
| The old side bar | Not on the page |

### A3. Largely rewritten
**`RewrittenNotice` and the starting view: unit**

| Case | Expected |
|---|---|
| Under 60% in place | Banner, both documents whole, scrolling apart |
| Exactly 60% or more | Lined-up view, no banner |
| You switch to the lined-up view | It stays there |

---

## Part B: Websites and versions

### B1. Check once, or reject
**The tracker (`track`, `trackNew`, `preview`, `previewNew`, `visit`, `trackBody`, `WebsiteError`, `asWebsiteError`, `withArchive`): unit with the pretend website**

| Case | Expected |
|---|---|
| The website works | Added, first version saved |
| The website refuses | Not added, nothing saved, reason given |
| The website does not answer | Not added, "try later" reason |
| New guideline and the website refuses | No empty guideline is left behind |
| Archive copy of 10 days | Accepted |
| Archive copy of 31 days | Rejected |
| A website tracked before now refuses | Stays, failed check recorded |
| Changing a tracked website to one that refuses | The old one stays |
| An old open page still asks for "reminders" | Ignored, still rejected |

**The pages (`RejectedWebsite`, `TrackDialog`, `AddWebsiteDialog`, `Findings`, `Blocked`, `Documents`, `WebsitesPage`): unit**

| Case | Expected |
|---|---|
| Refused | "It was not added" with the reason |
| Did not answer | Its own message with "Try again" |
| Guideline in the library | "Upload the PDF instead" opens its upload |
| New guideline | Points to the Generator |
| "Track with reminders" | Gone |

### B2. Frequency
**`setFrequency`, `nextCheck`, `runCheck`, `patchSource`, `frequencyBody`: unit and integration**

| Case | Expected |
|---|---|
| Every day, week, month | Next date is the last check plus that time |
| That date is already past | Next check is now |
| Only when I check | No next date |
| Back from "only when I check" | Gets a date again |
| While a check runs | Refused with a message, nothing lost |
| Guideline not tracked | Refused with a message |
| Unknown frequency | Refused |
| Head auditor tries | Refused |

**`FrequencySelect`, `WebsiteRow`, `SourceCard`: unit**

| Case | Expected |
|---|---|
| Choose another frequency | Saved at once, new date shown |
| Saving fails | Old choice comes back, with a message |
| Check running | Menu is off and says why |

### B3. Every PDF found
**The flag (`judgeDocument`, `sharedShare`): unit**

| Case | Expected |
|---|---|
| Half or more shared, both ways | Likely a new version |
| High share, but an earlier edition number | Maybe an older edition |
| The guideline inside a much bigger file | Part of a bigger file |
| Between 15% and 50% | Not sure |
| Below 15% | Different document |
| Exactly on 15% and 50% | The higher flag |

**The list (`createFoundPdfs`, `createVisitor`, `visit`, `rankDocuments`, `stableAddress`, `shelve`, `removeVersion`, `overview`, `state`, `forgetAll`, `versionShelf.share`, `isSame`, `add`, `remove`): unit with the pretend website**

| Case | Expected |
|---|---|
| 12 new PDFs on the page | All listed, 10 read, 2 "not read yet" |
| Next check | The other 2 are read |
| One minute is over | The rest waits for the next check |
| A PDF does not open, is too large, or has no text | "Could not be read", the others go on |
| It fails three checks in a row | Not tried again |
| PDFs seen before this release | "Seen before", no notice |
| Same text as a saved version | Not offered |
| Same PDF at a slightly different address | Listed once |
| The tracked file changed and is alike | Saved at once |
| The tracked file changed into another document | Waits for you |
| The tracked link is gone | The replacement waits, the check says so |
| You delete a version | The next check does not bring it back |
| Best match is an older saved version, not the latest | Judged against the best match |
| The guideline is deleted | Its list is deleted |

**The decisions (`addFoundPdfRoutes`, `useFoundPdf`, `dismissFoundPdf`, `bringBackFoundPdf`, `fetchFoundPdfs`): integration**

| Case | Expected |
|---|---|
| Use as new version | Saved, and that address is followed |
| Save as earlier version | Saved first in the list, followed address unchanged |
| Not this document | Hidden, no version |
| Undo that | Back in the list |
| The PDF is gone when you press the button | Message, nothing saved |
| Text already saved | Refused with a message |
| Head auditor decides | Refused; reading is allowed |
| Unknown entry | "Does not exist" message |

**The notice (`followUp.possibleVersion`): unit**

| Case | Expected |
|---|---|
| Three new PDFs in one check | One notice with the count |
| Nothing new | No notice |

**`FoundPdfs`, `FoundPdfRow`, `WebsitesPage` (`needsLook`, `summaryOf`, `decide`): unit**

| Case | Expected |
|---|---|
| Each of the seven labels | Shown correctly |
| Different, seen before, dismissed | Folded, with counts |
| Waiting PDFs | The website counts as "needs a look" |
| No PDFs found | No empty list |

### B4. Upload and settings
**`upload`, `uploadQuery`, `uploadVersion`: integration**

| Case | Expected |
|---|---|
| Less than half shared | Asks first, nothing saved |
| Upload anyway | Saved |
| Only a small part of a bigger file is the guideline | Asks first |
| First PDF of a guideline | No question |
| An older edition as the earliest version | No false warning |
| Same text as a saved version | Refused, as today |
| Not a PDF, or over 30 MB | Refused, as today |

**`GuidelineVersionsPage`, `VersionsOf`, `SourceCard` (`Tracked`, `Untracked`), `UploadVersionDialog`, `VersionDialogs`: unit**

| Case | Expected |
|---|---|
| Version history card | Has "Upload new version" for admins |
| Tracking settings card | Has address, frequency and checks, no upload |
| Link that opens the upload | Still works |
| Warning dialog | Shows the share, "Upload anyway" and cancel |
| Head auditor | Sees neither button |

---

## Part C: Checklist update with AI

### C1. The update
**The draft (`changeDraft`, `save`, `restore`, `draftFrom`, `ensureFirst`, `newerPdf`, `view`, `putDraft`, `deleteDraft`, `ChecklistVersionRepository`): unit**

| Case | Expected |
|---|---|
| Two admins edit from the same starting point | The second is told to reload, the first edit stays |
| An edit arrives while someone saves | It stays as a new draft |
| An older edition is added | The checklist stays with its own PDF |
| A PDF was skipped | Compared from the PDF really used |
| Checklist restored to v1.0 | The button comes back |
| The PDF it was made from is deleted | Still shown by name, a new starting PDF can be chosen |
| First question typed by hand | v1.0 |
| Another PDF arrives while a draft is open | The draft is not saved by itself |

**Finding clauses (`locateQuestions`, `itemMatch` helpers, `changeKey`, `editKey`, `withSameEdits`, `meaningByRules`): unit**

| Case | Expected |
|---|---|
| Quote word for word | Found by its text |
| Quote only names a passage or example | Found by its printed number |
| Numbers made up by the checklist | Not mistaken for clause numbers |
| Nothing fits | Marked as not found, goes to Claude |
| No quote at all | Goes to Claude |

**What needs no AI (`sortQuestions`): unit**

| Case | Expected |
|---|---|
| Same text, same number | Same |
| Same text, new number or page | "Clause updated" |
| "Not" was added | Goes to Claude |
| A number changed | Goes to Claude |
| "Must" became "may" | Goes to Claude |
| Two questions on one clause | Both handled |
| No wording changed at all | No AI, costs nothing |

**What Claude answers (`judgeChanges`, `judgeQuestions`, `writeNewQuestions`, `writeChecks`, `shapeItem`, `mergeDuplicates`, `reviewDrafts`, `sendStep`): unit with the pretend Claude**

| Case | Expected |
|---|---|
| Many changes | Sent in parts, none missing |
| Claude leaves a change out | Asked once more, then "not judged" |
| Claude names a question or change that does not exist | Ignored |
| Answer without a reason or without a guideline change | Question stays as it was |
| Answer is not readable | The run fails with a message |
| Text in the PDF that gives Claude orders | Sent only as quoted text |
| New requirement stated twice | One question |
| New requirement already covered | No question, listed as covered |

**Filling the draft (`applyDecisions`, `runUpdate`, `numberSections`, `sectionKey`, `severityFor`, `markUnfoundQuotes`, `isCovered`, `costUsd`): unit**

| Case | Expected |
|---|---|
| Changed question | Old and new kept, with reason and guideline change |
| Removal | Question stays until you decide |
| New question | In the fitting category, or a new one at the end |
| Change without a question | Listed with its reason |
| Cost | Adds up every request |

**The job (`createUpdateJobs`, `ChecklistUpdateRepository`, `addChecklistUpdateRoutes`): unit and integration**

| Case | Expected |
|---|---|
| Two admins press the button | One run, the second sees it running |
| Server restarts | Marked as stopped, draft untouched, can be started again |
| Claude is down, out of credit, refuses, or is cut short | Four different messages, nothing changed |
| No Claude key | Says so before starting |
| Unsaved changes in the draft | Must be saved or discarded first |
| Edit, save, restore or discard while it runs | Refused with a message |
| Delete one of its PDFs while it runs or waits | Refused with a message |
| Delete a PDF afterwards | Result and reasons are kept |
| Two different PDFs not given | Refused |
| Head auditor starts it | Refused |

### C2. Button and dialog
**`ChecklistUpdateAction`, `ChecklistUpdateDialog`, `useChecklistUpdate`, `fetchChecklistUpdate`, `startChecklistUpdate`, `VersionRow`, `ChecklistOfPdf`, `madeFromPdf`, `ChecklistVersionGroup`, `ChecklistCard`, `VersionsLink`: unit**

| Case | Expected |
|---|---|
| Each of the six states | Its own text, only on the newest PDF |
| Dialog | Shows both PDFs, time and price |
| Change "made from" | The comparison starts from that PDF |
| The two PDFs share less than half | Warning before you pay |
| Start fails | Message in the dialog |
| It finishes | The page changes to "Review changes" by itself |
| Head auditor | No button |

### C3. Create a checklist
**`readGuidelinePdf`, `extractWholeDocument`, `listRequirements`, `handlePdfParse`, `handleSave`, `keepOriginal`, `fetchVersionFile`: unit**

| Case | Expected |
|---|---|
| PDF without a checklist | "Create checklist", every question is new |
| Scan without text | Message, nothing paid |
| Generator page | Same text and same result as before |
| Checklist made in the Generator | Tied to its PDF, no update offered |

### C4. The review
**`UpdateReview`, `ReviewCard`, `ReviewFilters`, `ChangesWithoutQuestion`, `ChecklistVersionsPage`, `DraftEditor`, `DraftItemDialog`, `ConfirmDialog`: unit. `undoUpdateChange`, `decideRemoval`, `editItem`, `removeItem`, `bringBack`, `discard`, `save`: integration**

| Case | Expected |
|---|---|
| Each filter | Right questions and count |
| Changed card | Was, now, why, guideline text, pages |
| "Show in the guideline" | Opens Compare at that change |
| Edit | Your text is kept |
| Undo | Old question is back |
| Undo the last change | No v2.0, "nothing to change" noted |
| Removal card | Shows links and audits, then remove or keep |
| Save with undecided removals | Says those questions stay |
| Save as v2.0 | Library changes, number is right |
| Discard | Warns about the paid result, library untouched |
| More than 50 cards | First 50, then "Show more" |

### C5. Old suggestions removed
**`createFollowUp`, `follow`, `newVersion`, `catchUp`, `createGuidelineTracking`, `shownVersion`, `isPreparing`, `updatesPath`, `updatesText`: unit**

| Case | Expected |
|---|---|
| New PDF saved | One notice with the PDF and number of changes |
| New PDF saved | No AI is asked |
| Server stopped before the notice | Sent later, once |
| Old address of the update page | Opens the checklist page |
| Old waiting suggestions | No badge anywhere |

---

## Part D: Item list

### D1. Fold whole guidelines
**`AppItemPicker`, `GuidelineSection`: unit**

| Case | Expected |
|---|---|
| One guideline | Starts open |
| Two or more | Start folded |
| Click, or press Enter or Space | Opens and closes |
| Items picked inside | "1 picked · 122 items" |
| Nothing picked | "122 items" |
| Fold and open again | Picks and folded categories are kept |
| Guideline without a known name | No line, always open |
| App check and code check | Both work the same |

---

## Database
**Migration 019: unit, by reading the file**

| Case | Expected |
|---|---|
| What it does | Only adds two tables, removes nothing |
| One update per guideline | Enforced by the database itself |
| Reading from outside the server | Not possible |

## End to end, in a real browser
On the local website, with the pretend regulator website, database and Claude. Each at desktop, tablet and phone width.
1. Add a website that works, and one that refuses.
2. Change its frequency and reload.
3. Check, then use one found PDF, dismiss one and undo it.
4. Upload another document and see the warning.
5. Compare two editions: point at a change, use the arrows, jump to a moved passage.
6. Compare a rewritten edition.
7. Run an update, edit one question, undo one, decide one removal, save as v2.0.
8. Create a checklist from a saved PDF.
9. Fold and open guidelines in the item list and pick an item.

## What has no test, and why
- `config.ts` and the type lists: fixed values, no logic.
- `styles.ts` and the looks of cards: checked by eye in the browser.
- `createSupabaseFoundPdfs`, `createSupabaseChecklistUpdates` and the changed parts of `createSupabaseChecklistVersions`: the only real database is your live one, and tests must not touch it. I check their requests against a pretend Supabase, but the first real use is after you run the migration.
- **How good Claude's answers are:** a pretend Claude cannot show that. It needs one paid trial, about $0.60-2.50. I ask you first.
- Whether MCMC, ICO or eSafety let the app in later: that is up to them.

## Existing tests
Tests of behaviour that changes are rewritten: tracker, blocked websites, comparison, follow-up, checklist versions and the pages above. Tests of removed parts are deleted with them. All other tests must pass unchanged.

## How it is run
During the work I run only the tests of the part I am building. All server, website and browser tests run once at the end, then a code review and the security scan if its key is set.
