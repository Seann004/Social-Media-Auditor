# Test plan: connect an app once, then choose a checklist and it audits itself

## Context

You approved the plan on 26 Dec. Since then I've written the design and the two code-level plans. A fresh AI reviewer checked them against the code and found 12 problems, all now fixed on paper. No product code has changed yet.

This page lists every test in plain words, about 350 cases, before any code is written. Approving it starts the building. I still ask you before I edit any screen (the final look, once, as choices), before each push and before each paid run.

- **How I build:** part by part, each test written first. Then a code review, the check through the website, and a report with a screenshot per item.
- **Where the details are:** branch `feat/auto-audit`, folder `docs/superpowers/`. The design is `specs/2026-12-27-connect-once-auto-audit-design.md`. The code-level plans, which name every file, are `plans/2026-12-27-connect-once.md` (Parts 1 and 2) and `plans/2026-12-27-auto-audit.md` (Parts 3 to 5).

## What changed since you approved the plan

These points are new or stricter. Approving this page approves them too.

| Point | Why |
|---|---|
| A proven answer that also carries a "Needs human review" mark isn't filled in. It stays a suggestion you accept with one click | The mark asks for a person. So far, 18 of the 57 answers with every quote found carry one, 16 of them about a default setting |
| Filled-in answers are held in the head auditor's name until an auditor keeps or changes them. Everyone sees them as "Filled in by AI" | 8 of the 10 projects with an app have no auditor yet, so nobody could hold them. They don't count in the agreement score between auditors |
| When a later audit finds a different answer but can't prove it, the AI's earlier answer is removed and the new one is a suggestion | Nobody had confirmed the earlier one |
| A "Keep it anyway" button when SafetyAudit can't tell whether you're signed in | Some apps show visitors no log-in button to compare with |
| A second account can be connected while the first one's screens are being saved. An account that needs reconnecting can be reconnected during an audit | Otherwise you'd wait up to an hour, or for the whole audit |
| A password or login name can't be changed while a run uses the account | The run could save the old login's sign-in over the new one |
| If an audit runs on your own computer and you switch it off, opening the project on the live site more than 10 minutes later ends the audit with the answers it has | Otherwise it would block the project. A server that only restarts still carries on |
| "Audit the 14 left" after an audit that stopped early | So finished items aren't paid for twice |
| Items that only show in the app's code aren't visited in the app | A visit can't find them, and costs $0.17–0.20 |
| An audit works in turns of up to an hour | Other checks get their turn, and the browser's memory is freed |
| A login saved in several older projects still counts as several accounts, each with its own password try a day | Only projects without an account of their own share one. Remove the account from an older project and it shares too |

**Names added to the list you approved.** Every new function is named in its section below.

- **New files:** `appConnectionCheck.ts`, `appConnectRoutes.ts`, `appRunSetup.ts`, `appAuditItem.ts`, `passageCache.ts`, `notifications/appUrl.ts`, `services/filledAnswers.ts`. They keep the files short, and much of their code moves there from longer files.
- **Changed too:** `dbService.ts` (`fetchAuditResults`, `upsertAuditResult`, `saveAuditFindings`, `saveEvidenceImages`, `computeInterRaterReliability`), `mappingService.ts` (`fetchProjectSuggestions`, `acceptSuggestions`), `appJudge.ts` (`judgeRound`), `appHelpPages.ts` (`roundPicks`), `appRunner.ts` (`reassess`), the website's `useStore.ts`, and the server's example settings.
- **Removed:** `markInterruptedRuns`, which failed every server's runs whenever one server started. The planned `keepAlive` became part of `createRunKeeper`.
- **Database file:** it also lets a change recorded in `Evidence_App_Change` belong to no checklist item.

## Where the tests run

- **Unit:** one rule on its own.
- **Integration:** the real server code, with a real browser on the practice app, or through the server's real web addresses.
- **End-to-end:** the website in a browser.
- **Practice app and stand-in AI:** a small made-up social app, and an AI that gives prepared answers. Both run only on this computer and cost nothing.
- **Test data:** every test makes its own data in memory, and it's gone when the test ends. No test reaches the live database, its storage, a real app or a paid AI.
- **Who acts:** a head auditor and an auditor that exist only in the test's own data. On the live site, only your own account.

**Words used below:** a *check* is today's check of up to 10 picked items. An *audit* covers the whole checklist. A *run* is either of these, or a saving of screens. The *settings walk* opens every settings section of an account, one by one.

---

## Part 1. Connect an account once

**1.1 The database file and the new account fields** (`017_auto_audit.sql`, `claimPasswordTry`, `linkAppSource`, `listSharingProjects`, `listAccountsOfProjects`, `saveAppSource`, `updateTestAccount`, in both stores: `createMemoryAppRepository`, `createSupabaseAppRepository`) · Unit. The project has no Postgres to run the file on, so the file is checked as text, and the fields on the in-memory store and a stand-in for Supabase.

| Case | What should happen |
|---|---|
| Read the file | Every column and rule of the design is there, and nothing deletes a table or a row |
| Run it a second time | Every line allows for it already being there |
| Make a new account | "Not connected", with no reason and no dates |
| Change the four connection fields | They read back the same |
| Write down a password try | Accepted once. A second server that saw the same old state is refused |
| Link a project to the one holding the accounts | The link reads back, and the holding project lists it |
| Ask for the accounts of several projects | All of theirs, and nobody else's |
| Give the linked project its own address | The link is gone |

**1.2 Keeping the whole sign-in** (`sealSignIn`, `openSignIn`, `appCookies`, `inAppScope`, `takeSignIn`, `putSignIn`, `createSignInStore`, `createSessionPool`, `loadSignIn`, `saveSignIn`, `noteSignedIn`, `signInOf`, `saveSignIns`) · Unit for sealing, integration with a real browser for the rest.

| Case | What should happen |
|---|---|
| Open a sign-in saved before this change (cookies only) | It still works |
| Save and open a whole sign-in | Nothing is lost |
| Open it with another key, project or account, or open a saved password as a sign-in | Nothing comes out. Four cases |
| Storage of a site outside the app | Left out. Storage of the app's log-in address is kept |
| A sign-in over 2 MB | The app's browser database is left out first, then its local storage. Cookies always stay |
| Save a sign-in with nothing of the app left in it | The stored one is cleared, as today |
| The database refuses the save | Reported as not saved. The log has only the error's name |
| The app stored something in the browser in run 1 | It's there on the first page of run 2. Two cases: local storage, browser database |
| An account seen signed in | Saved after each item and at the end |
| An account never seen signed in, or signed out later | Not saved, so the earlier good sign-in stays. Two cases |
| The audit Chrome on your computer is used, and the account is connected | A fresh session opens with the saved sign-in |
| The same, for a sign-in window | It opens its own fresh session |
| The same, for an account that isn't connected | Works as today |

**1.3 Is the account signed in?** (`signInOffers`, `showsSignInForm`, `looksSignedIn`) · Unit.

| Case | What should happen |
|---|---|
| Visitors see "Log in", the account doesn't | Connected |
| The account's page has a password field | Signed out |
| The account's page shows the same "Log in" as a visitor's | Signed out |
| The account's page has "Login activity", or a cookie banner | Still connected. Two cases |
| The account's page is a bot check, or asks for a code | Can't tell, with the reason. Two cases |
| The account's page is empty | Can't tell: "The app's page was empty." |
| Visitors see no log-in either | Can't tell, with the reason |
| A "Change password" page | Not taken for a sign-in form |

**1.4 The check itself** (`confirmSignedIn`) · Integration with a real browser on the practice app.

| Case | What should happen |
|---|---|
| A good sign-in | Connected, and the renewed sign-in is given back |
| An expired sign-in | Signed out |
| No saved sign-in | Signed out |
| The page never answers | Can't tell: "The app's page didn't load on this server." |
| "Log in" shows first and goes away within 5 seconds | Connected |
| The account's page already shows the form | The visitor's page isn't opened |
| Afterwards | Both sessions are closed |

**1.5 Recording it, and the notice** (`recordConnection`, `createEvidenceNotices`, `tellReconnect`, and `createAuditData` with `getProjectInfo` and `listSiblingProjects`) · Unit.

| Case | What should happen |
|---|---|
| Connected | The time is set. The day's limit on typing the password goes on |
| Needs reconnect, or not connected | The last good time stays. Two cases |
| An account needs a person | One notice, to the head auditor of the project holding the account and nobody else |
| The same event twice | Still one notice |
| No head auditor, or the notice can't be sent | It's logged and the run goes on. Two cases |
| Read the notice | The account's label, the app and the reason. No login name |
| Projects on "instagram" and "Instagram" | Treated as the same platform |
| Another head auditor's projects | Left out |

**1.6 The password is typed at most once a day** (`mayTypePassword`, `createPasswordGate`, `runCheck` with its `signInByItself` step, `checkItems`) · Unit for the rule, integration for typing it.

| Case | What should happen |
|---|---|
| Never tried | Allowed, and written down before anything is typed |
| Tried 23 hours ago | Refused. The account shows "Needs reconnect" and one notice is sent |
| Tried 25 hours ago | Allowed |
| Already "Needs reconnect" | Refused, without a second notice |
| Login name and password on one form | Counted as one try |
| Two servers at the same moment | Only one may type |
| Signed in, then signed out by the app the same day | Not typed again. "Needs reconnect" |
| Refused twice | One notice |
| A wrong password | Typed once. When the AI tries again it's refused |
| The form goes away only after 3 seconds | Counted as signed in |
| A code page nobody clears | "Needs reconnect", with that reason |
| A code page a person clears | Signed in |
| The same step refused for another reason | The day's try isn't used up |
| The app keeps signing the account out between items | The password is typed once. Then the account isn't used again in that run, and one notice is sent |
| The next run that day | Types nothing |
| Item 2 ends signed out | The sign-in saved after item 1 is still the stored one |
| You enter a new password | "Not connected", and one try is allowed again |

**1.7 Connect, Check again, Keep it anyway** (`openSignInWindow`, `SignInWindow.done`, `createAppRouter`, `addSignInWindowRoutes`, `isAccountInUse`, `startAppRun`, `toTestAccountView`, `createEvidenceModule`) · Integration: the real server addresses, and the practice app for the window.

| Case | What should happen |
|---|---|
| Done before signing in | "Nobody is signed in yet…". The window stays, nothing is saved |
| Done on the code page | The window stays, nothing is saved |
| Done when signed in | Connected, saved, window closed |
| Saving fails | The window stays: "The sign-in couldn't be saved. Press Done again." |
| It can't tell | The window stays, with the reason and "Keep it anyway". That button shows only here |
| Keep it anyway | Saved, with a note that a person confirmed it |
| Done pressed twice quickly | One check |
| The 10-minute limit passes during the check | The window doesn't close |
| Check again on a good sign-in | Connected, with the new time |
| Check again on an expired one | "Needs reconnect" and one notice |
| Check again when the app doesn't load | The state stays, and the reason is shown |
| Check again on an account never connected | "Connect this account first." |
| The app can't be opened on this server | That sentence, not a general error |
| Connect or Check again while a check uses the account | Refused, with the reason. Two cases |
| The same for an account that needs reconnecting | Allowed |
| Start a check while a sign-in window is open | Refused |
| Connect pressed twice at the same moment | One window |
| An account of another project | Not found |
| Change the password or login name | "Not connected", and the old sign-in is deleted. Two cases |
| Change either one while a check uses the account | Refused, with the reason. Changing only the label is saved |
| Read every answer of the server | No password, code, cookie or saved sign-in |
| A server without its secret key | Says that this isn't set up |

**1.8 One set of accounts for all your projects on an app** (`connectedSetupFor`, `setupProjectOf`, `rememberSharedSetup`, `lockSetup`, `loadAppSetup`, `checkAndJudge`, `reassess`, `toAppSourceView`) · Unit for the choice, integration for a run.

| Case | What should happen |
|---|---|
| A project with its own accounts | Uses its own |
| A project already linked to one | Keeps that one, even if another was connected later |
| The linked project has another head auditor now, or no accounts left | The link is ignored. Two cases |
| No link | The most recently checked connected project of the same head auditor and app is offered |
| Another head auditor's, another app's, or one never connected | Never offered. Three cases |
| Look at shared accounts | No login names. Someone who can't open the other project doesn't see its name |
| A check in the new project | Signs in with the shared sign-in and saves it back. Its steps belong to the new project |
| Only looking at the page | Links nothing. Starting a run does |
| Add an own account | The sharing ends |
| Remove a shared account while the other project's check runs | Refused |
| A sign-in window is open on the project holding the accounts, and a check starts on the other | Refused |
| Re-assess in the new project | The AI is still told each account's age |

**1.9 The website** (`ConnectionChip`, `SharedSetupNote`, `AccountRow`, `AppSetup`, `SignInWindow`, `useSignInWindow`, `checkConnection`, `signInDone`, `AppSummary`, `EvidencePanel`, `setupStateOf`, `isAppSetupComplete`, `appRunBlocker`, `barStatus`, `NotificationBell`, `Topbar`) · Unit for each piece, end-to-end for phone width.

| Case | What should happen |
|---|---|
| The three states | "Connected · checked 26 Dec", "Not connected", "Needs reconnect" with its reason |
| The button beside each | Check again, Connect, Reconnect |
| Press Done | "Checking the sign-in…", then the window closes, or shows the sentence and stays. Two cases |
| Keep it anyway | Asks once before it saves |
| Press Check again | The result shows on the row. While a run uses the account the button is off, with the reason |
| Shared accounts | Says whose they are, with a link if you can open that project. No login names, no edit buttons |
| "Use other accounts for this project" | Opens the form |
| The summary | "1 account connected" |
| An auditor signs in | Sees the bell too |
| A reconnect notice | Has its own icon and opens the project |
| Phone width (375 px) | Nothing is cut off |

---

## Part 2. Long jobs carry on after a restart

**2.1 Signs of life and picking up again** (`serverName`, `createRunKeeper`, `beatRuns`, `listSilentRuns`, `claimRun`, `abandonRun`, `runEvidenceJob`, `isStale`, `sweepStaleRuns`, `runTimeoutMsOf`, `createRunQueue` with `known` and `waitingCount`, `createEvidenceModule`, and `createRun` and `updateRun` in both stores: `createMemoryRepository`, `createSupabaseRepository`) · Unit, with a clock the test controls. Integration for starting a server.

| Case | What should happen |
|---|---|
| Start a server | No run is failed at once |
| A check of this server that has been silent for 2 minutes | Ends as failed: "The server restarted…" |
| A run of another server | Not touched |
| An audit, or a saving of screens, of this server that went silent | Goes on, exactly once, even if two copies look at the same moment. Two cases |
| A run waiting its turn on this server | Stays alive and isn't taken |
| An audit waiting for tomorrow | Isn't taken early and doesn't count as lost |
| You open the project a minute after that waiting time, or just after this server was off for 11 minutes | The audit isn't ended, it goes on. Two cases |
| You open the project or start a run, and another server's run has been silent for 11 minutes | That run is ended. At 9 minutes it isn't |
| A run is ended elsewhere while this server works on it | This server stops and writes nothing more |
| The database doesn't answer when a run's turn comes | The run is taken up later, not failed |
| A run made before this change | Today's age rule |
| The database fails during a sign of life or a look | Logged, and the next one still happens. Two cases |
| Stop the server | No timer is left |
| The server's name | Stays the same after a new deploy on Railway. On a computer it's the computer's name. Two cases |

---

## Part 3. Save the app's screens

**3.1 One set-up for every kind of run** (`appRunSetup.ts`: `openCheckSetup`, `closeCheckSetup`, `checkInApp`, `putBack`; `executeAppRun`; `checkOne`; `listSteps`) · Integration. Apart from the long read, this only moves code, so today's app-check tests must all pass without being changed.

| Case | What should happen |
|---|---|
| Every existing app-check test | Passes as it is, and as many as before |
| Read a run with 1,250 steps | All 1,250 come back, although the database gives at most 1,000 at a time |

**3.2 A walk that belongs to no item, and accounts that must be signed in** (`runCheck`, `ensureSignedIn`, `recordStep`, `addStep`, `putBack`) · Integration on the practice app.

| Case | What should happen |
|---|---|
| Walk the settings without an item | Every section is recorded, and the AI is never called |
| Go on from step 41 | The first line says "Step 41" |
| Opening a section flips a switch | Recorded and put back |
| A bot check | The walk stops, with the reason |
| Replay an item, or list unfinished items | These steps don't appear. Two cases |
| The sign-in expired and the app opens on a page with only a "Log in" link | The link is opened, the password is typed once, and the walk goes on |
| The password is refused, or was already typed today | "Needs reconnect", one notice, and no page is saved. Two cases |
| A signed-in page that says "Log in to another account" | Counts as signed in |
| Comparing with what a visitor sees | That page is opened at most once per turn, and only when a log-in shows |
| A check of picked items | As today |

**3.3 Saving the screens** (`executeCollect`, `collectAccount`, `openMainPages`, `mainPagesOf`, `collectHelpPages`, `roundPicks`, `collectStateOf`, `startCollect`, `activeCollect`, `isSittingOver`, `renew`, `isAccountInUse`, `listCollectRuns`, `latestRun`, `latestResultRun`, `latestResultRunOfSource`, `activeRun`, `countRunsSince`) · Unit for the choices, integration for the walk.

| Case | What should happen |
|---|---|
| Two connected accounts and one that isn't | Only the two are opened, each with every settings section, main pages and saved text |
| A link seen on one page only | Not a main page. On two pages it is |
| "Log out", "Delete account", another site, a page already open | Never opened. Four cases |
| More than 15 main pages | 15 are opened |
| A long settings page | The saved picture shows a row 1,500 pixels down. Checks of picked items keep today's window size |
| A bot check on the first account | That account is left with a note, the second is still saved, and the run ends as partly done |
| The app's daily time limit on one account | Ends only that account |
| The server stops during account 2 | Account 1 isn't opened again. Account 2 is saved from its start, and step numbers never repeat |
| The same account is cut off twice | Noted, and the next account is saved |
| A setting changed by the walk | Put back. After a restart it's put back before anything else. Two cases |
| An account turns out to be signed out | No page is saved under its name, and its last good screens still count |
| An account with a sign-in window open | Left out until the window closes |
| An account is connected during the walk, or during the help pages | It's saved too. Two cases |
| Another check waits after 20 minutes | It goes first, then the saving goes on |
| Nothing could be saved | Ends as failed, with the reason |
| The project is deleted meanwhile | Ends quietly |
| 100 items and 60 help pages allowed | At most 30 in the first round and 60 in all |
| Today's run limit, "last run", "running now" and the results | Leave a saving of screens out. Five lookups, in both stores |
| Connect an account | Saving starts by itself, once. If it can't be started, Connect still works. Two cases |
| A saving that was lost with its server | Doesn't block a new one |
| While the first account is being saved | A second can be connected. Checking the first, or removing either, is refused with the reason. Three cases |

**3.4 Reading the saved screens back** (`savedScreensOf`, `areFresh`, `sweptSettingsFrom`, `pickSavedScreens`, `withPassageCache`, `helpPagesOfRuns`, the server's answer about the app's set-up) · Unit.

| Case | What should happen |
|---|---|
| Two accounts saved in different runs | The newest complete set of each |
| An account that needs reconnecting | Its last screens are still used |
| A set cut short by a bot check or a restart | Doesn't replace the complete one before it. It's used only when there's no other. Two cases |
| Screens 6 days old, and 8 days old | Fresh, and not fresh |
| One connected account without screens | Not fresh |
| 100 screens, and one holds the item's words | That one is picked and put nearest to the question. At most 60 are sent, plus every record of the settings walks |
| The same page needed by many items | Read from the database once, with the same result |
| Help pages of two runs | Both are used, and a page of the app isn't taken for a help page |
| Ask the server about the app's set-up | How many screens there are, from when the oldest are, and whether saving is going on |

---

## Part 4. Audit the whole checklist

**4.1 What counts as proven** (`judgeRound`, `confirmClaims`) · Unit.

| Case | What should happen |
|---|---|
| Yes or no, every quote found on its page, the second check agrees, no mark | Proven |
| "Partially" | Not proven |
| No quote | Not proven |
| One of two quotes not found | Not proven |
| The second check is switched off, failed, or disagrees | Not proven. Three cases |
| A default-setting mark | Not proven |
| SafetyAudit adds why an item wasn't visited | It shows after the AI's reason |

**4.2 One item** (`answerFromSavedScreens`, `isSettled`, `visitForMissingEvidence`, `betterOf`, `keepEarlierAnswer`, `whyNotAnswered`, `visitTokenLimit`, `fetchProjectChecklistItems`) · Unit for the choices, integration on the practice app for a visit.

| Case | What should happen |
|---|---|
| The answer is on a saved screen | Answered without opening a browser |
| A "no" when the settings weren't all opened | Not accepted as an answer |
| A visit | Skips the settings walk, and opens only accounts that may be used and are signed in |
| A bot check during a visit | Nobody is waited for, and that account is set aside |
| The app's daily limit during a visit | The account is set aside until the next day |
| A visit longer than 10 minutes | Cut off, and changed settings are put back |
| Screens of an account whose setting was changed | Not used for later items |
| Little money left | The visit gets less, and the final judging is always kept back |
| The saved screens and the visit give different results | The visit's, if its quotes were found. Otherwise the one that has an answer. Two cases |
| Earlier proven "yes", now "couldn't tell" | The "yes" stays |
| Earlier proven "yes", now "no" | The "no" replaces it |
| Items that need the company's records | Not visited: "This needs the provider's own records, which the app doesn't show." |
| Items that only show in the code | Not visited: "This shows in the app's code, not in the app." |
| Items nothing can show | Not visited: "Nothing SafetyAudit can open would show this." |
| No account connected | Not visited: "No test account was connected, so this wasn't looked for in the app." |
| Every account was stopped | "The app stopped the test accounts before this could be looked for." |
| Two visits were cut off | "Two visits to look for this were cut off." |

**4.3 The whole audit** (`executeAudit`, `nextMove`, `auditStateOf`, `endAudit`, `endAuditNow`, `endLostAudit`, `stopRun`, `removeSuggestion`, `appPartialSummary`, `carryForward`, `endItemRun`, `copyToTwins`, `tellAuditFinished`) · Unit for "what comes next", integration on the practice app with a stand-in AI for the rest.

| Case | What should happen |
|---|---|
| What comes next | All items are read first, then the open ones are visited, then what can't be visited is stored with its reason |
| Start again from any stored state | Every item still ends stored |
| Six items: three on saved screens, one needs documents, two need a visit | Two visits, six results, finished |
| Items linked as the same requirement | Answered once and copied |
| An item is deleted during the audit | Skipped |
| The project is deleted during the audit | Ends quietly |
| The AI fails on one item | Only that item is listed as not checked |
| The AI can't sort the open items into "in the app", "in the code" or "neither" | Every open item is visited |
| The audit is submitted meanwhile | Ends at the next item |
| Stop during a visit | Ends within that visit, settings put back, answers kept |
| The end, also when it failed | One notice to whoever started it and one to the head auditor. One if they're the same person, none to whoever stopped it. Four cases |
| Accounts connected but no screen could be saved | Ends with that reason, before any AI call |
| Restart after two items | Goes on with the third |
| Restart during a visit | Visited at most once more |
| Restart right after a visit changed a setting | It's put back before the next page is read |
| Restart between an answer and its quotes | Judged again, one result |
| Restart right after an answer is stored | Not asked again. The answer stays a suggestion |
| Restart just before the end, or while the end is written | One result per item, one notice, and items not checked are still listed as not checked. Two cases |
| The cost so far after a restart | Carried on, not counted from zero |
| The $15 limit | Ends the audit, never more than one AI call past it |
| The AI's own limit, or no credit left | Ends with that reason. Two cases |
| A bot check on one of two accounts | No more requests from that account, and the other is used. When both are stopped, the rest say why. Two cases |
| The only account is signed out, and you reconnect it during the audit | It's used at the next visit |
| The daily limit on the only account | The audit waits a day with no AI cost, then goes on. After three such days it ends with reasons. Two cases |
| Another check waits | It goes first after 20 minutes, and the audit ends the same |
| An audit that isn't finished after 50 turns | Ends with its answers, and the rest is listed |
| Screens are still being saved, here or on another server | The audit waits, with no AI cost. Two cases |
| The computer running the audit is switched off, and you open the project 11 minutes later | The audit has ended with its answers, the rest is listed, and one notice is sent |

**4.4 Start, stop and price** (`startCollect`, `startAudit`, `stopAudit`, `createAutoAuditRouter`, `createAndQueue`, `auditMaxUsd`, `auditTokenCap`, `auditEstimate`, `toRunView`, `createEvidenceRouter`, `createAppRouter`) · Unit for the price, integration for the server's addresses.

| Case | What should happen |
|---|---|
| Price of 122 items | About $5–13 |
| Price of 3 items | Up to $1 |
| A price above the limit | Shows the limit |
| The free AI | No price |
| The limit set on the server, or set wrongly | Used, or $15. Two cases |
| Start without a connected account and without saved screens | "Connect a test account first." |
| Start on a submitted audit, during another run, or past the project's day limit (5 runs) | Refused, and nothing is queued. Three cases |
| No saved screens yet, or older than 7 days | Saved first, then audited. Two cases |
| Start on a draft project | It moves to "in progress" |
| "Audit the N left" | Exactly the items the last audit didn't check. None left: "Nothing is left to audit." Two cases |
| Stop while it runs here, on another server, while it waits, and after its server is gone | It ends each time. Four cases |
| The Create Project offer | Never shows another head auditor's app. An auditor can't ask for it. Two cases |
| Answers while the audit runs | Show at once, over the last results |
| Replay an answer read from a saved screen | Shows the screens its quotes came from |
| Re-assess on a whole audit | Refused: "Use Audit the rest instead." |
| Read every answer of the server | No internal state, server name or login name |
| A server without its secret key | Says that this isn't set up |

---

## Part 5. Fill in the proven answers

**5.1 Answers held for the project** (`filledAnswersOf`, `isFilledByAi`, `takeOverFilledAnswer`, `fillAnswer`, `withdrawFill`, `fetchAuditResults`, `upsertAuditResult`, `saveAuditFindings`, `saveEvidenceImages`, `computeInterRaterReliability`, `fetchProjectSuggestions`, `acceptSuggestions`) · Unit, on a stand-in for Supabase.

| Case | What should happen |
|---|---|
| An auditor adds a note, a finding or a photo to a filled-in item | It becomes their answer. The AI's reason and pictures stay, beside the new photo. Three cases |
| An auditor picks another answer | Theirs, without the AI's reason and pictures |
| An auditor clicks into the findings box and out again | Nothing is saved. It's still the AI's |
| An answer a head auditor gave by hand earlier (there are 2 today) | Never taken for the AI's |
| An auditor answers at the very moment the AI fills in, or the AI fills in while an auditor saves | One answer, the auditor's. Two cases |
| Somebody edited the text meanwhile | The AI doesn't replace it |
| The agreement score between auditors | The same with and without AI answers |
| An auditor answers a linked item | The AI's answer on the other one is neither offered nor written over |
| A database without the evidence tables, or a read that fails | No AI answers, and an error as for today's answers. Two cases |
| A project without any AI answer | Everything as today. The existing tests pass unchanged |

**5.2 Filling in** (`mayFill`, `fillProvenAnswers`, `recordDecision`, `evidencePaths`, `signEvidence`, `toDecisionView`, `latestDecisionViews`) · Unit for the rule, integration for an audit.

| Case | What should happen |
|---|---|
| A proven answer on an untouched item | Filled in, with reason and picture, marked as the AI's |
| Linked items of a proven one | Filled in too, each with its own mark |
| The item has a person's answer, note, finding, flag or decision | Never filled in. Five cases |
| An unproven or marked answer | Stays a suggestion. Two cases |
| A submitted audit | Nothing is filled in |
| The AI's own earlier answer, and a new proven one | Replaced |
| The AI's own earlier answer, and a different one it can't prove | The earlier one is removed, the new one is a suggestion |
| The AI's own earlier answer, and now the same one unproven, or no answer | The earlier one stays. Two cases |
| A crash between the mark and the answer | The next turn writes the answer once, also when it replaces an earlier one. Two cases |
| A person gives the same answer at that moment | It's shown as theirs |
| A check of picked items, public pages or code | Never fills anything in. Three cases |
| Keep | The answer and the decision are the auditor's |
| Change without a reason, and with one | Refused, and accepted |
| Someone sends "filled in by AI" to the server by hand | Refused |

---

## The website for Parts 3 to 5

**6.1 App section and Create Project** (`WholeAudit`, `AuditProgress`, `useWholeAudit`, `AutoAuditTick`, `AppRunSection`, `AppSummary`, `AppItemPicker`, `RunProgress`, `AppRunProgress`, `RunSummary`, `RunResults`, `EvidencePanel`, `useEvidence`, `barStatus`, `runningText`, `CreateProjectPage`) · Unit for each piece, end-to-end for the whole path.

| Case | What should happen |
|---|---|
| Screens saved, and being saved | "84 screens saved 26 Dec", and "Saving the app's screens…" that updates by itself |
| Before the start | "122 items · about $5–13 · stops at $15" and "Audit this checklist" |
| It can't start | The button is off, with the reason |
| "Check only some items" | Folded, and works as today |
| While it runs | "48 of 122 done · 31 answered · 17 need a closer look", "It goes on if you close this page.", Stop |
| After Stop | "Stopping…", then the summary |
| Waiting for the next day | "Goes on tomorrow at 09:10", and the page asks the server once a minute instead of every 3 seconds |
| Ended with some left | "Audit the 14 left", and no Re-assess button |
| Create Project, app not connected | No tick box |
| Create Project, app connected | An unticked box naming the project it's connected from and the price. It follows a change of platform or checklists |
| Ticked | The audit starts once the project exists. If it's refused, the project is still there and says why. Two cases |
| Not ticked | Nothing starts |
| Phone and tablet width (375 and 768 px) | Nothing is cut off |

**6.2 Audit page and report** (`AiFilledToggle`, `isFilledByAi`, `provenance`, `suggestionState`, `responseAction`, `ProvenanceBadge`, `SuggestionCard`, `ItemSuggestion`, `EvidenceBar`, `EvidenceDrawer`, `SUGGESTIONS_NOTE`, `useResponseFlow`, `useReportDecisions`, `useStore` with `reloadAnswers`, `AuditPage`, `ReportsPage`) · Unit for each piece, end-to-end for the whole path.

| Case | What should happen |
|---|---|
| A filled-in item, for every auditor without an own answer | The answer shows as chosen, "Filled in by AI · 26 Dec", reason, picture, Keep and Change |
| Keep, or click the same answer | Accepted. One answer and one set of pictures remain. Two cases |
| Click another answer, or Change | Asks for a reason first. Two cases |
| Type a note or finding first | Nothing is lost |
| Click into a box and out again | Nothing is saved, and it stays the AI's |
| Add a first photo, and a second | The AI's pictures stay. Two cases |
| Answers arrive while you type | They appear without a reload, and your text stays |
| The filter | Counts and shows those nobody has kept or changed |
| Submit | "31 filled in by AI, 12 nobody has looked at yet", and it still submits |
| Head auditor's view and the report | "Filled in by AI", with no person's name beside it |
| The note on the evidence bar | Says that a whole-checklist audit fills in answers with proof |
| Phone and tablet width (375 and 768 px) | Nothing is cut off |

---

## Through the website on this computer, by hand

End-to-end. The real server and website, with a stand-in database in memory, the practice app and a stand-in AI, all started by me and removed afterwards. Each step gets a screenshot for the report. Steps 1 and 2 come after Parts 1 and 2, the rest after Part 5.

1. Add an account. Press Done too early, then sign in, Done, Check again. Let the sign-in expire, Check again, Reconnect.
2. Create a second project. It uses the same account. Restart the server during a check.
3. Create a third project with the box ticked. Restart the server while it saves screens, and again while it answers. Touch nothing else. Every item ends with an answer or a reason, and the notice arrives.
4. Keep one answer, change one, use the filter, submit, open the report.
5. A bot check during an audit. Stop. "Audit the N left".
6. The same screens at phone width.

## On the live site, with your own account

| Step | Who | Cost |
|---|---|---|
| Run the database file once in Supabase | You | None |
| Push Part 1. It carries the commits already waiting on `main` (5 today: a fifth, for the Compare page, was added on 27 Dec) | Me, after your OK | None |
| Connect TikTok and Instagram, once each | You | None |
| Check again after a server restart, and the next day | Me, on the website | None |
| **Stop point:** if an app refuses the sign-in, I bring you choices | | |
| Push Parts 2 to 5 | Me, after your OK | None |
| Trial: a new project made for it, its checklist cut to 10 items picked at random, deleted afterwards | Me, after your OK | At most about $2.50 |
| Compare every filled-in answer of the trial with its picture, and tell you how many are wrong | Me | None |
| One full audit of a checklist you choose | Me, after your OK | About $12–13. It stops at $15 |

## Existing tests that have to change

| Test | Why |
|---|---|
| `index.test.ts`, `repository.test.ts`: starting a server fails every run | That rule goes away |
| `appSignInLive.test.ts`: Done closes a window where nobody signed in | The window now stays open and says so |
| `browser.ownChrome.test.ts`: a single account always uses the audit Chrome's own sign-in | Now only while it isn't connected |
| `appSignIn.test.ts`, `appSession.signIn.test.ts`, `appRunner.signIn.test.ts`: a saved sign-in is a list of cookies | It's the whole sign-in |
| `appRunner.lockout.test.ts` | The same rule, now with the once-a-day limit |
| `SignInWindow.test.tsx`, `Topbar.test.tsx`, `appEvidence.spec.ts` and the tests of the other screens in this plan | New texts and buttons, auditors see the bell, picking items is folded |

If any other existing test has to change, the report names it.

## What has no test of its own, and why

- **Moved without changes:** `appUrlOf`, `addSignInWindowRoutes`, `openCheckSetup`, `closeCheckSetup`, `pagesOf`, `helpPagesOf`, `seenScreenLines`, `memoryStepsOf`, `changedAccountsOf`. Their existing tests cover them.
- **Types and limits:** they only describe data, and the cases above use them.
  - Changed: `EvidenceRun`, `NewRun`, `RunPatch`, `EvidenceRepository`, `TestAccount`, `TestAccountPatch`, `TestAccountView`, `AppSource`, `AppSourceView`, `AppRepository`, `AppSessionPool`, `AppStep`, `NewAppStep`, `StepContext`, `CheckInput`, `CheckDeps`, `AssessItem`, `AuditData`, `AuditDb`, `RunView`, `StopReason`, `Decision`, `NewDecision`, `DecisionView`, `NoticeKind`, `SavedSignInStore`, `SignInRepo`, the website's `types.ts` files, and the numbers in `config.ts`.
  - New: `AccountConnection`, `SavedSignIn`, `SavedOrigin`, `SignInState`, `SignInCheck`, `ConfirmInput`, `ProjectInfo`, `EvidenceNotices`, `PasswordGate`, `ProjectSetup`, `SharedSetupDeps`, `JobState`, `RunKeeper`, `CheckSetup`, `HelpState`, `InAppInput`, `JobEnd`, `CollectState`, `SavedWalk`, `SavedScreens`, `AuditMemory`, `SetAside`, `AuditState`, `AuditMove`, `AuditOffer`, `FilledAnswers`, `FillAnswerInput`, `FillPlan`.
- **The database file on a real Postgres:** the project has none. The file is checked as text, and you run it once.
- **Real apps signing in, real bot checks, a real Railway restart, a real email:** they can't be automated without the live site. The live steps cover the first three. Emails use the sender that's there today.
- **How good the real AI's answers are:** the stand-in AI can't show that. The paid trial does.
- **A HawkScan security scan:** it needs a key that isn't set on this computer. Without it, security is covered by the cases above and the code review.
- **`README.md` and the server's example settings:** text only.
