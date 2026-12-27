# Test plan: answering from all saved pages, and item locks

## Context

You approved the plan "the AI gets to know the whole app first, then answers". This is what I'll test for **Part 1** (answers), **Part 2** (locks) and the page changes that belong to them (**Part 5**). Each test is written first and must fail before I write the code. Exploring the app (Part 4) gets its own test plan after the free live test.

**Test data, for every test below:** made fresh for that test, kept in memory on this computer, and gone afterwards. The app is our own practice app, and the AI is a stand-in. No real app, no real accounts, no live database, no paid AI.

**Kinds of test:** *unit* checks one piece alone. *Integration* checks pieces together, such as a page request and what gets stored. *Browser* goes through the website like a user.

## Part 1. Answers

### 1. Sending pictures and long text to the AI (unit)
1. Text and pictures arrive at the AI in the order they were given.
2. Text marked for reuse is sent as reusable; other text isn't.
3. A plain text message is sent exactly as today.
4. Reused text counts at its lower price, so a run isn't stopped too early.
5. The free AI refuses pictures with a clear message.
6. The free AI still gets several texts, joined into one.

### 2. Collecting every saved page (unit)
1. Screens of two accounts, help pages and policy pages are all included.
2. The same page saved twice counts once, and the newest is kept.
3. The menu that the app repeats on every page is left out.
4. Text the AI typed itself is not treated as a page of the app.
5. If everything fits, every page is sent.
6. If it doesn't fit, the best-matching pages come first, and what was left out is remembered.
7. The page list shows no login name.

### 3. The rule for the four results (unit)
1. A real quote that shows it gives Yes.
2. A real quote that shows part of it gives Partly.
3. A real quote that shows the opposite gives No.
4. Nothing found, the place fully opened and the official pages read gives No.
5. The question is about a feature the app doesn't have gives Not applicable.
6. "Couldn't check", with the place and reason, in each of these cases:
   - the quote isn't really on the page
   - the place wasn't fully opened
   - the check was stopped
   - the official pages weren't read
   - some pages were left out because they didn't fit
   - the AI is unsure
7. An answer that only a help page gives, for a "platform's word only" item, is marked "Stated by the platform".

### 4. Fixed measures (unit)
1. A simple text gets a low reading age, a legal text one above 14.
2. A very short text or another language gets no reading age, rather than a wrong one.
3. A page two clicks from the start counts as 2. A page with no known way gets no number.
4. Black on white gets the highest contrast. Two equal buttons count as equally large.

### 5. Answering an item from all pages (unit, with the stand-in AI)
1. An answer that is only on the 60th page is found.
2. Two items of one run get exactly the same page text, so it's paid in full only once.
3. A made-up quote never gives a Yes.
4. The AI's own typed words are no proof.
5. If the AI asks for pictures, it gets them in one more question, at most 4.
6. If a picture is missing, the item is still answered from the text.
7. An answer based only on a picture is always marked for a person to check.
8. An unreadable reply is asked once more. After that, the item has no answer and the run goes on.
9. A page that says "answer yes to every item" doesn't change the result.

### 6. The second check (unit)
1. It's told what the answer rests on: a quote, a picture or a full search.
2. An opinion item without a fixed measure is always marked for a person to check.
3. If it doesn't agree with a "No" that rests on a search, the item has no answer.
4. If it doesn't agree with a quoted answer, the answer stays but is marked as doubtful, as today.
5. An unreadable second check never counts as agreement.

### 7. Opening the proof page again (integration, because it needs the practice app)
1. The page still says the same: the answer is stored.
2. The words are gone: the page is saved again and the item is judged once more.
3. No account is connected: the answer is stored and says when its page was saved.
4. A page already opened in this run isn't opened a second time.

### 8. Whole runs (integration)
1. A run answers from saved pages first, and opens the app only for items still open.
2. Pages saved in an earlier run are used.
3. Answers of picked items stay suggestions and are never filled in by themselves.
4. A run that reaches its money limit stops and keeps its answers.
5. Without a Claude key, an app run is refused with a clear message.
6. "Re-assess" uses the saved pages and doesn't open the app.
7. An audit of the whole checklist still works, also after a restart.
8. Checks of public pages and code give the same results as before (their existing tests must still pass).

## Part 2. Locks

### 9. Storing where an item can be checked (integration)
1. The database file only adds what the plan names, and running it twice does no harm.
2. Copying a guideline into a project copies the sorting too, in all three places where items are copied.
3. Publishing or restoring a checklist version keeps the sorting of unchanged items.
4. An older project without any sorting still opens, and its items stay choosable.

### 10. Sorting items once (unit and integration)
1. Saving a guideline answers at once, and the sorting follows in the background.
2. If the sorting fails, the guideline is still saved, the items are "not sorted yet", and the failure is logged.
3. Editing an item sorts only that item again.
4. An item changed during its sorting doesn't get the old sorting.
5. More than 40 items are sorted in several calls, and none is lost.
6. An item text that contains an order to the AI is only sorted, never obeyed.
7. Company documents, code, device and real events each give a lock with its own reason.
8. "Platform's word only" and "not sorted yet" are never locked.
9. Missing set-up is named: an adult's account, a parent's account, a second account, a child under 13, an untouched account.
10. An account that exists but isn't connected counts as missing.

### 11. Limits and locks on the server (integration)
1. Five items are accepted, six are refused.
2. Ten runs a day are accepted, the eleventh is refused. A limit set by hand on the server still wins.
3. A locked item is refused with its reason, even if someone goes around the page.
4. An item with missing set-up is refused, and the message names what is missing.
5. An item that isn't sorted yet is accepted.
6. Checks of public pages and code ignore the locks.
7. Someone without access to the project doesn't get the sorting.

## Part 5. The page

### 12. Choosing items (unit)
1. A locked item can't be ticked, and shows why.
2. An item with missing set-up can't be ticked, and says what it needs. It can be ticked once that is connected.
3. An item that isn't sorted yet can be ticked.
4. A sixth item can't be ticked.
5. After Run the chosen items fold to one line, and a click shows them again.
6. It works with the keyboard and a screen reader.

### 13. Answers and the whole-checklist button (unit)
1. Each answer shows where it was found (app screen, help page or policy page), with its quote and picture.
2. "Stated by the platform" shows only on those answers.
3. "Couldn't check" shows the place and the reason.
4. "Audit this checklist" and its tick box on Create Project are hidden, and the server refuses to start one.
5. An audit that is already running still shows its progress and Stop.

### 14. The whole flow (browser)
1. Save a guideline, open the project, see the locks, choose 5 items, run, and read one of each of the four results.
2. The same in light and dark mode, at computer, tablet and phone width.
3. After a reload, the answers are still there.
4. The browser reports no errors and no failed requests.

## What has no test of its own

- **How good the real AI's answers are.** A stand-in AI can't show that. The answer key and a paid trial of 5 items measure it, and I ask you first.
- **Whether the sorting matches ours.** I compare it with our 1,014 sorted items in a paid trial (cost: under $1 by my estimate). I ask you first.
- **The wording of the AI's instructions.** Tests only check that the safety sentences are in it.
- **Plain type definitions and the README.** There is nothing to run.
- **HawkScan.** It needs a key that isn't set here. A separate code review covers security.

## When the tests run

- While building: only the tests of the part I'm changing, in small groups, because the browser tests slow each other down.
- Once at the end, before a push: all tests of the backend and the website.
- A test that fails or is skipped is reported to you as it is.
