# Guideline tracking, Compare page and checklist update with AI

## Context
You gave ten points about guideline tracking and later an eleventh about the item list, and said "go ahead". Today the app tracks websites it cannot open, hides most PDFs it finds, and makes AI suggestions that nobody uses. This plan fixes that, and lets a new guideline edition update the existing checklist, with you reviewing every change.

## 1. What you get, point by point

| Your point | What will happen |
|---|---|
| 1. First check | Adding a website checks it once, at once. If that fails, it is not added and you see why. "Track with reminders" goes away. |
| 2. Frequency | Each website has a frequency menu. A change is saved at once. |
| 3. Many PDFs | A check lists every new PDF it finds, each with a flag. You decide per PDF. |
| 4. Hover | Pointing at a change lights up the matching text on the other side, also when it moved. |
| 5. Side bar | Removed. The previous/next arrows stay. |
| 6. Largely rewritten | Both documents are shown whole, each in its own order. Clicking a passage jumps to its match. |
| 7. Upload and settings | "Upload new version" and "Tracking settings" are two separate things. |
| 8. AI button | The latest PDF has "Update checklist with AI" while your current checklist was made from another PDF. |
| 9. Based on the old one | The AI gets today's checklist and the differences between the two PDFs. Unaffected questions stay as they are. |
| 10. Review | You see every change with old text, new text, the reason and the guideline change behind it. |
| 11. Item list | Each whole guideline folds in the "AI evidence assessment" window. |

**My choices, because you did not answer these. Change them if you disagree:**
- A changed file at the tracked address is saved at once, but only if it is clearly the same document. Every other PDF waits for you.
- AI changes come already filled in and you undo wrong ones. Each removal needs its own click.
- With several guidelines in the item list, they start folded. A single one starts open.
- Only an AI update moves a checklist to v2.0. Hand edits stay v1.x, even when a newer PDF is waiting. Today a single hand-typed question is enough to get v2.0.

## 2. What I measured

- **Refused websites:** of the regulators' addresses the app knows, only EDPB let the app in when I tried each site once. MCMC, ICO and eSafety refuse. Under point 1 you must upload those PDFs yourself. The two MCMC websites you already track stay, but if you stop one, you cannot add it again while it refuses.
- **Many PDFs is real:** the MCMC page lists 15 PDFs, the EDPB page 19.
- **Wrong PDF:** version 2 of the Malaysian Child Protection Code is really an EDPB draft (4.9% shared text). The app gave no warning. I leave it for you to delete.
- **Same document or not:** I had only two real old/new pairs: they shared 62% and 94%. Unrelated documents shared at most 9%, two sister codes of MCMC 35-46%. So below 50% gives a warning. One number is not enough: an older edition, or a big file that contains the guideline, also scores high. The app therefore measures both ways and flags those cases.
- **Finding moved text:** 52 of 54 matches I checked were right. When a sentence appears several times, about 5% landed on the wrong copy, so the text around it must decide.
- **"Nearly the same" is not safe:** with "not" added, 99% of the tested sentences still counted as alike (70% or more shared). So only word-for-word unchanged text skips the AI.
- **How much stays the same differs a lot:** in one EDPB checklist, 38 of 56 quotes are word for word the same in both editions. In the 147-question one, only 19 are, because most quotes just name a passage. There, most questions go to Claude.
- **A second check of my design** found ways to lose work or publish unread AI changes. They are solved in C1 and listed in section 5.

## 3. How the pages will look

**Tracking settings, on a guideline's versions page**
```
Tracking settings                     [Check now] [Change website] [Stop tracking]
www.edpb.europa.eu/...    Check: [Every week v]    Last check 26 Dec · Next 2 Jan

New PDFs found (4)
  Guidelines 03/2022, version 2.0    Likely a new version · 94% shared
                                     [Use as new version] [Not this document]
  Guidelines 03/2022, draft          Maybe an older edition
                                     [Save as earlier version] [Not this document]
  > 2 different documents
```
**Version history**
```
Version history                                        [Upload new version]
v2 · Edition 2.0    No checklist made from this version yet
                    [Update checklist with AI]  Compare  View  Rename  Delete
v1 · Edition 1.0    Checklist v1.0, v1.1
```
**Compare**
```
Moved and reworded: page 4 -> page 12 · 3 of 467   [up] [down]
+--------- Older ---------+ +--------- Newer ---------+
| ...the text you point   | | ...lights up here too   |
+-------------------------+ +-------------------------+
```
**Review of the AI update**
```
From version 1 to version 2 · 28 Dec · $0.90
[All 156] [Changed 21] [New 9] [Remove? 3] [Clause updated 40] [Same 83]

Changed   Was: ...    Now: ...
          Why: the guideline now asks for this before sign-up
          Guideline: old text -> new text, page 14 -> 17   Show in the guideline
          [Edit] [Undo]
Remove?   Why: the clause is gone · 2 links, used in 1 audit  [Remove] [Keep]
```
**Item list**
```
v Australia eSafety checklist      1 picked · 122 items
> EDPB audit checklist             147 items
```
The numbers in the review sketch are examples. The app has one light theme, so there is no dark version. Every page also works on a phone.

## 4. The work

File names below are inside the guideline tracking feature unless another place is given.

### Part A: Compare page (points 4, 5, 6)

#### A1. Find a passage anywhere in the other edition
- **What it does:** after today's comparison, text that seems only removed or only added is searched for in the whole other edition. With at least half of its phrases found, it becomes "moved", with its word changes shown. When the text appears several times, the copy with the same text around it wins. The comparison also reports how much text stayed in place.
- **New:** `passages.ts` with `createPassageIndex` and `findPassage`.
- **Reused or changed:** `compare.ts` (`compareDocuments`, `findMoves`, `movedDraft`, `reworded`), `diffRuns.ts` (`runsOf`), `types.ts` (`Change`, `Comparison`), `versionShelf.ts` (`compare`).
- **System impact:** changes existing behavior: some changes now shown as "removed" and "added" become one "moved" change, for everyone who compares. Counts stored for older versions are not recalculated.

#### A2. Highlight both sides, no side bar
- **What it does:** pointing at a change highlights it on both sides. For added text, the other side shows where it would go. If the match is off screen, a note says "On page 12. Click to go there". On a touch screen, tapping does the same. The arrows go through all changes in reading order, and one line names the current change. "Comparing..." and errors with "Try again" move above the documents.
- **New:** `components/ChangeStepper.tsx` (`ChangeStepper`, moved out of the side bar), `components/ChangeText.tsx` (`Parts`, `Part`, moved), `changeLine.ts` (`changeLine`, `readingOrder`).
- **Reused or changed (server):** `reviewRoutes.ts` is replaced by `compareRoutes.ts` (new, `addCompareRoutes`), which keeps the plain compare address; `routes.ts` (`createTrackingRouter`).
- **Reused or changed (website):** `pages/ComparePage.tsx`, `CompareView.tsx` (`CompareView`, `SideSection`, `SideTitle`), `CompareToolbar.tsx`, `LinedUpPane.tsx` (`Rows`, `GapFill`), `PageSlice.tsx`, `PdfPage.tsx`, `PdfPane.tsx`, `DocumentPane.tsx`, `PageMarks.tsx` (`Highlight`, `MarginBars`, `Caret`), `marks.ts` (`marksOf`, `wordBoxes`, `sentenceBoxes`, `markColour`, `caretColour`, `barColour`), `useLinedUpView.ts`, `useComparison.ts`, `scrollSync.ts` (`matchingPlace`), `format.ts`, `types.ts`, `api.ts` (`compareVersions`).
- **Removed:** `ChangePanel.tsx`, `ChangeList.tsx`, `FindUpdates.tsx`, `changeKinds.ts`, `explainChanges`.
- **System impact:** changes existing behavior: the "Rule changes / Wording changes" list and the "stricter / looser" labels and their reasons disappear from the Compare page, for admins and head auditors. The saved reasons stay in the database.

#### A3. Largely rewritten guidelines
- **What it does:** when less than about 60% of the old text is still in place, a banner says so. The page then starts with both documents whole and scrolling separately. You can still switch to the lined-up view.
- **New:** `components/RewrittenNotice.tsx` (`RewrittenNotice`).
- **Reused or changed:** `CompareView.tsx`, `CompareToolbar.tsx`, `types.ts`.
- **System impact:** changes existing behavior: heavily rewritten guidelines open in another view, for everyone who compares.

### Part B: Websites and versions (points 1, 2, 3, 7)

#### B1. Check once, or reject
- **What it does:** a website is added only if its first check works. Otherwise you see "It was not added", the reason, and "Upload the PDF instead". The message tells "refused the app" from "did not answer, try later". A copy from the Internet Archive counts only if it is at most 30 days old. A rejected website gives no reminders; only the guidelines the app knows by name keep their weekly news search.
- **New:** `components/RejectedWebsite.tsx` (`RejectedWebsite`).
- **Reused or changed (server):** `tracker.ts` (`TrackRequest`, `createTracker`, `visit`, `preview`, `previewNew`, `track`, `trackNew`; `takeRefusal` and `refusals` removed), `routes.ts` (`trackBody`), `download.ts` (`WebsiteError`, `asWebsiteError`), `archive.ts` (`withArchive`).
- **Reused or changed (website):** `TrackDialog.tsx`, `AddWebsiteDialog.tsx`, `Findings.tsx` (`Blocked`, `Documents`), `pages/WebsitesPage.tsx`, `types.ts`, `api.ts` (`previewAddress`, `trackAddress`, `previewNewAddress`, `trackNewGuideline`).
- **System impact:** changes existing behavior: admins can no longer add a website that refuses the app. Websites already tracked stay.

#### B2. Change the frequency
- **What it does:** a menu with every day, week, month, or only when I check. The next check date follows at once, also when you switch back from "only when I check". While a check is running, the menu waits until it is done.
- **New:** `setFrequency` in `tracker.ts` and in `api.ts`, one new address in `routes.ts` (`frequencyBody`), `components/FrequencySelect.tsx` (`FrequencySelect`).
- **Reused or changed:** `tracker.ts` (`Tracker`, `runCheck`, `nextCheck`), `repository.ts` (`patchSource`), `format.ts` (`FREQUENCY_LABEL`), `WebsiteRow.tsx`, `SourceCard.tsx`, `pages/WebsitesPage.tsx`, `pages/GuidelineVersionsPage.tsx`.
- **System impact:** purely additive (nothing existing is touched); the frequency in the tracking dialog works as before.

#### B3. List every PDF found
- **What it does:** each check lists PDFs it has not shown before. It opens about 10 per check, likely ones first; the rest say "not read yet" and are read next time. Flags: likely a new version, maybe an older edition, part of a bigger file, not sure, different document. "Use as new version" saves it and follows that address from then on; an older edition can be saved as an earlier version instead. The 45 PDFs that earlier checks already saw appear folded as "seen before", without a notice. "Not this document" can be undone. You get one notice per check. A version you delete does not come back at the next check.
- **New:** `foundPdfs.ts` (`createFoundPdfs`), `foundPdfRepository.ts` (`FoundPdf`, `FoundPdfRepository`), `supabaseFoundPdfs.ts` (`createSupabaseFoundPdfs`), `foundPdfRoutes.ts` (`addFoundPdfRoutes`), database table `Guideline_Found_Pdf`, `components/FoundPdfs.tsx` (`FoundPdfs`, `FoundPdfRow`), and in `api.ts`: `fetchFoundPdfs`, `useFoundPdf`, `dismissFoundPdf`, `bringBackFoundPdf`.
- **Reused or changed (server):** `visit.ts` (`createVisitor`, `Found`, `tryCandidates`, `visit`), `tracker.ts` (`runCheck`, `shelve`, `removeVersion`, `overview`, `state`, `forgetAll`, `waitingAfter`; `dismissPossible` removed), `documentLinks.ts` (`rankDocuments`, `stableAddress`), `sameDocument.ts` (`sharedShare`, `judgeShare`, `Likeness`), `versionShelf.ts` (`share`, `isSame`, `add`, `remove`), `followUp.ts` (`possibleVersion`), `routes.ts`, `index.ts`.
- **Reused or changed (website):** `WebsiteRow.tsx`, `SourceCard.tsx`, `pages/WebsitesPage.tsx` (`needsLook`, `summaryOf`, `decide`), `pages/GuidelineVersionsPage.tsx`, `types.ts`. `PossibleVersion.tsx` and `dismissPossible` are removed.
- **System impact:** changes existing behavior: a found PDF is no longer saved by itself. Only a changed file at the tracked address is, when at least 50% is the same. If the tracked link disappears from the page, its replacement waits for you too.

#### B4. Upload apart from tracking settings
- **What it does:** "Upload new version" moves to the Version history card. The "Official source" card becomes "Tracking settings". An upload that shares less than 50% with the guideline asks "Upload anyway?" first.
- **New:** nothing.
- **Reused or changed:** `pages/GuidelineVersionsPage.tsx` (`VersionsOf`), `SourceCard.tsx` (`Tracked`, `Untracked`), `UploadVersionDialog.tsx`, `VersionDialogs.tsx`, `api.ts` (`uploadVersion`), `routes.ts` (`uploadQuery`), `tracker.ts` (`UploadRequest`, `upload`), `versionShelf.ts` (`share`), `keepOriginal.ts`.
- **System impact:** changes existing behavior: the upload button moves, and admins get a warning for a PDF that looks like another document.

### Part C: Update the checklist with AI (points 8, 9, 10)

#### C1. The update itself
- **What it does:**
  1. The app compares the PDF the checklist was made from with the new one, and finds each question's clause in both.
  2. Questions whose clause is word for word the same stay, without AI. Only their clause number is updated if needed. If no wording changed at all, no AI runs and it costs nothing.
  3. Claude reads every change and says what it means for the checklist.
  4. Claude keeps, changes or suggests removing the affected questions, and writes questions for new requirements. Every answer must name the guideline change behind it.
  5. The app checks the answers and fills the draft. The library does not change yet.

  Guideline changes that led to no question are listed with the reason. A change Claude did not answer is shown as "not judged". The update runs only when you press the button. A failed or interrupted run changes nothing and says so. Only one can run per guideline, whoever starts it.

  Rules that protect your work: the comparison always starts from the PDF the current checklist was really made from, also when versions were skipped or an older checklist was restored. The new checklist is tied to the exact PDF that was used, not to its number. If two admins change the draft at the same moment, the second one is told to reload instead of overwriting the first.
- **New:** a folder `backend/src/features/checklistUpdate/` with `types.ts` (`UpdateJob`, `UpdateResult`, `QuestionDecision`, `ChangeOutcome`), `places.ts` (`locateQuestions`), `sortQuestions.ts` (`sortQuestions`), `judgeChanges.ts` (`judgeChanges`), `judgeQuestions.ts` (`judgeQuestions`), `newQuestions.ts` (`writeNewQuestions`), `applyDecisions.ts` (`applyDecisions`), `run.ts` (`runUpdate`), `jobs.ts` (`createUpdateJobs`), `repository.ts` (`ChecklistUpdateRepository`), `supabaseRepository.ts` (`createSupabaseChecklistUpdates`), `routes.ts` (`addChecklistUpdateRoutes`), `config.ts`; and the table `Checklist_Update`.
- **Reused or changed (tracking):** `checklistVersions.ts` (`createChecklistVersions`, `ensureFirst`, `newerPdf`, `view`, `changeDraft`, `save`, `restore`, `draftFrom`, `freezeBeforeNewPdf`), `checklistVersionRepository.ts` (`ChecklistVersionRepository`), `supabaseChecklistVersions.ts` (`putDraft`, `deleteDraft`), `checklistVersionRoutes.ts`, `tracker.ts` (`compare`, `removeVersion`), `versionShelf.ts` (`read`), `compare.ts` (`compareDocuments`), `meaning.ts` (`meaningByRules`, `changeKey`), `sameEdit.ts` (`editKey`, `withSameEdits`), `itemMatch.ts` (`shared`, `likeness`, `clauseBody`, `similarQuestions`; takes over `isCovered`), `index.ts`.
- **Reused or changed (Generator):** `send.ts` (`sendStep`), `merge.ts` (`mergeDuplicates`), `review.ts` (`reviewDrafts`), `requirements.ts` (`Requirement`), `wholeDocument.ts` (its second step becomes a shared function, `writeChecks`; `shapeItem` is shared too), `numbering.ts` (`numberSections`, `sectionKey`), `severity.ts` (`severityFor`), `quoteCheck.ts` (`markUnfoundQuotes`), `failure.ts` (`WholeDocumentError`), `config.ts` (`costUsd`).
- **System impact:** changes existing behavior: a new PDF no longer starts AI suggestions by itself and no longer saves an unfinished checklist draft into the library. For admins, hand edits stay v1.x, and two edits at the same moment no longer overwrite each other.

#### C2. The button and its dialog
- **What it does:** the latest PDF shows one of: "Create checklist", "Update checklist with AI", "Update running", "Review changes", "Checklist made from this version", or "Checked, nothing to change". The dialog shows which two PDFs are compared, the expected price and time. You can correct which PDF the checklist was made from. If the draft has unsaved changes, you must save or discard them first; nothing is published for you. While it runs, the checklist cannot be edited and that PDF cannot be deleted. Admins only.
- **New:** `components/ChecklistUpdateAction.tsx` (`ChecklistUpdateAction`), `components/ChecklistUpdateDialog.tsx` (`ChecklistUpdateDialog`), `useChecklistUpdate.ts` (`useChecklistUpdate`), and in `api.ts`: `fetchChecklistUpdate`, `startChecklistUpdate`.
- **Reused or changed:** `VersionList.tsx` (`VersionRow`, `ChecklistOfPdf`, `madeFromPdf`), `ChecklistVersionGroup.tsx`, `ChecklistCard.tsx`, `VersionsLink.tsx`, `pages/GuidelineVersionsPage.tsx`, `types.ts`, `paths.ts` (`checklistPath`).
- **System impact:** changes existing behavior: while an update runs, admins cannot edit that checklist or delete that PDF.

#### C3. Create a checklist from a saved PDF
- **What it does:** a guideline that has a PDF but no questions (like EDPD) gets "Create checklist". It uses the Generator's own steps, and the result goes to the same review. A checklist made in the Generator is now also tied to the PDF it was made from, so the app does not offer a needless paid update.
- **New:** `frontend/src/features/generator/readGuidelinePdf.ts` (`readGuidelinePdf`, moved out of the Generator page).
- **Reused or changed:** `wholeDocument.ts` (`extractWholeDocument`), `requirements.ts` (`listRequirements`), `frontend/src/features/generator/pdfText.ts` (`sizedPageLines`, `cleanPdfText`), `pages/GeneratorPage.tsx` (`handlePdfParse`, `handleSave`), `keepOriginal.ts` (`keepOriginal`), `api.ts` (`uploadVersion`), `routes.ts` (`uploadQuery`), `checklistVersions.ts` (`ensureFirst`), `api.ts` (`fetchVersionFile`), `checklistUpdate/run.ts`, `checklistUpdate/jobs.ts`.
- **System impact:** purely additive (nothing existing is touched); the Generator page works as before.

#### C4. The review
- **What it does:** the checklist page shows the whole new checklist with filters: changed, new, remove, clause updated, same. Undo puts the old question back. Undecided removals stay in the checklist. Before a removal you see its links and how many audits use it, because those ties cannot be repaired. The library changes only on "Save as v2.0". If every change is undone, there is no v2.0, as you decided; the page notes "checked against this PDF, nothing to change". "Discard" warns that the paid result is thrown away.
- **New:** `components/UpdateReview.tsx` (`UpdateReview`), `components/ReviewCard.tsx` (`ReviewCard`), `components/ReviewFilters.tsx` (`ReviewFilters`), `components/ChangesWithoutQuestion.tsx` (`ChangesWithoutQuestion`), and in `api.ts`: `undoUpdateChange`, `decideRemoval`.
- **Reused or changed:** `pages/ChecklistVersionsPage.tsx` (`ChecklistOf`), `DraftEditor.tsx`, `DraftItemDialog.tsx`, `ConfirmDialog.tsx`, `ChangeText.tsx`, `useChecklistVersions.ts`, `checklistVersions.ts` (`editItem`, `removeItem`, `bringBack`, `discard`, `save`).
- **System impact:** purely additive (nothing existing is touched); hand editing works as before.

#### C5. Remove the old automatic suggestions
- **What it does:** the old update cards and page go, because C1-C4 replace them. The old page address opens the checklist page. The notice about a new PDF stays, but only names the PDF and the number of changes. The old database tables stay, but the waiting suggestions are no longer shown.
- **New:** nothing.
- **Changed:** `followUp.ts` (`createFollowUp`, `follow`, `newVersion`, `catchUp`; `prepare` and `freeze` removed), `index.ts` (`createGuidelineTracking`), `routes.ts`, `http.ts` (`shownVersion`), `useTracking.ts` (`isPreparing`), `frontend/src/App.tsx`, `paths.ts` (`updatesPath`), `VersionsLink.tsx` (`updatesText`), `VersionDialogs.tsx`, `types.ts`, `DESIGN.md`.
- **Removed (server):** `review.ts`, `reviewRoutes.ts`, `reviewRepository.ts`, `supabaseReview.ts`, `suggest.ts`, `ruleAi.ts`, `askGroq.ts`, `withChecklistDraft`, `asVersionItem`, `toAskAbout`, `affectedItems`.
- **Removed (website):** `UpdatesCard.tsx`, `UpdateCard.tsx`, `pages/ChecklistUpdatesPage.tsx`, `useUpdates.ts`, `fetchUpdates`, `suggestUpdates`, `acceptUpdate`, `rejectUpdate`.
- **System impact:** changes existing behavior: suggestions no longer appear by themselves, for admins.

### Part D: Item list (point 11)

#### D1. Fold whole guidelines
- **What it does:** each guideline line is a button that opens and closes its whole section. It always shows how many items it has and how many are picked, so nothing picked is hidden.
- **New:** `GuidelineSection` inside `AppItemPicker.tsx`.
- **Reused or changed:** `frontend/src/features/evidence/components/AppItemPicker.tsx` (`AppItemPicker`), used by `AppRunSection.tsx` and `RepoRunSection.tsx`; `appState.ts` (`groupPickItemsByGuideline`, `guidelineTitle`) is used as it is.
- **System impact:** changes existing behavior: with several guidelines, the list starts folded for everyone who runs an AI assessment.

### Tests
Existing tests of everything above change with it, and each new file gets its own. The full list comes in the test plan, which you approve separately.

## 5. What can go wrong, and what the plan does

| Case | Handled by |
|---|---|
| Wrong PDF uploaded or found | Warning below 50% (B3, B4) |
| Server restarts during a paid run | The job is kept in the database, marked as stopped, and can be tried again (C1) |
| Two admins press the button | One run per guideline (C1) |
| Claude is down, at its limit, or cut short | Nothing changes, a message says why (C1) |
| An older edition is added later and renumbers the PDFs | The checklist remembers its PDF itself, not only its number (C1) |
| Unread AI changes go live when another PDF arrives | Nothing is saved without your click (C1, C2) |
| A bad update is restored to v1.0 | The button comes back, because it looks at the current checklist (C1) |
| The PDF is deleted during or after an update | Refused while it runs or waits for review; the result and reasons are kept afterwards (C1) |
| Removing a question deletes its links and its ties to audits for good | Both numbers are shown first (C4) |
| Nobody looks at the found PDFs | Shown as "needs a look" on the Websites page (B3) |
| A website starts refusing later | It stays tracked and shows the failed check, as today |

Accepted for now:
- Running audits keep their own copy of the questions, as today.
- A confirmed link to another guideline stays confirmed after its question changes, as today. No real checklist has a confirmed link yet (the 7 that exist are in test guidelines).
- New questions from an update are not compared with other guidelines for links.

## 6. Order, cost and what I need from you

1. Part A, then B, then C, then D, in a separate copy of the project.
2. **Database:** one new migration, 019, adds two tables. You run it in Supabase before the new server goes live. The old server keeps working with it.
3. **Cost per update, expected and not measured:** about $0.60-1.20 and 4-6 minutes for a normal new edition, up to about $2.50 for a rewrite or a checklist whose quotes only name passages. The page shows the real cost.
4. **Paid trial runs:** tests use a fake Claude. I ask you before any real run.
5. **Going live:** I push only after you say so. The copy includes the newer two-step Generator, which is not on GitHub yet, so pushing publishes that too.

**Not in this plan:** all 65 notification emails tried so far failed. The cause is only in the server's log.

## 7. How I will check it
- Each part is built test first, with a fake website, a fake Claude and its own test data, never your real data.
- Then I use the website like you would, on desktop, tablet and phone width: add a website that works and one that refuses, change a frequency, decide on found PDFs, compare a normal and a rewritten edition, run an update against the fake Claude, undo and save, and fold guidelines.
- All test suites run once at the end, followed by a code review and the security scan if its key is set.
- One paid trial with a real new edition, only after you agree to it. It shows the real cost, time and quality.

## 8. Existing behaviour that changes

Moved text shown as one change; no side bar on Compare; rewritten guidelines open in another view; refusing websites cannot be added; found PDFs wait for you; upload button moves and warns; no automatic AI suggestions; unfinished drafts are not saved by themselves; hand edits stay v1.x; a checklist is locked while its update runs; two edits at once no longer overwrite each other; guidelines in the item list start folded when there are several.
