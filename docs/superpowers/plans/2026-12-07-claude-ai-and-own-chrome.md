# Claude for the audit AI, and own-Chrome browsing — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Audit AI calls go to Claude Sonnet 5.5 when `CLAUDE_API_KEY` is set, with Groq as the fallback. Optionally, the app audit runs in a Chrome the auditor started, which makes its own requests, so sites see a real browser.

**Architecture:** `aiCall.ts` becomes a dispatcher (`callAiJson`). A model id starting `claude-` goes to the new `claudeCall.ts`, which uses `@anthropic-ai/sdk`; anything else goes to the existing Groq path. `index.ts` picks the key and model. Own-Chrome mode is a flag on the guarded context (`ownBrowser`):
- the route handler checks each URL with the same guard;
- it then calls `route.continue()` rather than fetching from Node;
- redirect hops are caught after the fact by the existing request listener and `refusalInRedirectChain`;
- `runCheck` waits for a bot check to clear.

**Tech Stack:** TypeScript (ESM), Express, Playwright, vitest, `@anthropic-ai/sdk` ^1.17.

**Spec:** `C:\Users\den51\.claude\plans\jiggly-strolling-popcorn-of-666f866c-0539-44ef-a8ea-3aaa9fce3e98.md` (approved plain-language plan)

## Global Constraints

- Default Claude model is `claude-sonnet-5-5`, overridable by `EVIDENCE_CLAUDE_MODEL`.
- Key env var: `CLAUDE_API_KEY`. Never log, print or put it in an error message. Pass it to the SDK explicitly (`new Anthropic({ apiKey })`), because the SDK only reads `ANTHROPIC_API_KEY`.
- No `temperature` on Claude requests: Sonnet 5.5 rejects non-default sampling. No `budget_tokens`. No forced `tool_choice`. No assistant prefill.
- Effort `low` via `output_config: { effort }`, and adaptive thinking (omit `thinking`).
- Server-side fallback: `client.beta.messages.create({ betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', ... })`.
- Cache the system prompt with `cache_control: { type: 'ephemeral' }` on the system text block.
- Groq behavior is unchanged when `CLAUDE_API_KEY` is unset.
- Own-Chrome mode needs both `BROWSER_WS_ENDPOINT` and `BROWSER_OWN_CHROME=on`.
  - **Deviation from the spec's "one setting":** `BROWSER_WS_ENDPOINT` alone already means "a remote browser with server-side fetching", and an existing capture test relies on that. The start script prints both lines.
- Repo style: no semicolons, single quotes, 2-space indent. Never run prettier. No `findLast`.
- Commits are `<type>: <description>`, by explicit paths, with no attribution. Never commit `backend/package-lock.json` changes that aren't ours.
  - Exception: this plan adds a dependency, so `package.json` and `package-lock.json` are committed together in Task 1. Before staging, check `git diff backend/package-lock.json` is only the SDK addition plus the user's earlier change. If the user's earlier change is present, stop and ask.

## Review Focus

1. **Claude reply wrapped in prose or ```json fences.** Expect the JSON to still be parsed, and `null` (unreadable) only when there is no JSON object at all. Pinned in Task 1.
2. **Credit balance exhausted.** This is a 400 whose message says the credit balance is too low. Expect a `ClaudeLimitError`, so the run stops with the "limit" outcome rather than a crash per item. Pinned in Tasks 1 and 2.
3. **The key appearing in logs or errors.** Expect error text to carry the status only. Pinned in Task 1.
4. **A refused address in own-Chrome mode, both direct and via redirect.** Expect a direct refusal to be aborted before loading, and a redirect hop to be recorded as a violation with `gotoGuarded` returning blocked. Pinned in Task 3.
5. **A bot check that never clears.** Expect the stop after the wait limit with the same `blocked` outcome as today. Pinned in Task 4.

---

### Task 1: Claude JSON call

**Files:**
- Create: `backend/src/features/evidence/claudeCall.ts`
- Modify: `backend/src/features/evidence/config.ts` (add the constants below)
- Modify: `backend/package.json`, `backend/package-lock.json` (`npm i @anthropic-ai/sdk`)
- Test: `backend/tests/unit/features/evidence/claudeCall.test.ts`

**Interfaces:**
- Produces:
  - `callClaudeJson(opts: AiJsonOptions, deps?: { baseURL?: string }): Promise<AiJsonResult>`, with the same shape as the Groq call.
  - `class ClaudeLimitError extends Error { readonly reason: 'credit' | 'rate' }`
  - `parseJsonReply(text: string): unknown | null`
- Config:
  - `DEFAULT_CLAUDE_MODEL = 'claude-sonnet-5-5'`
  - `CLAUDE_EFFORT = 'low'`
  - `CLAUDE_THINKING_ROOM_TOKENS = 4_000`, added to the caller's `maxTokens`
  - `CLAUDE_MAX_RETRIES = 2`
  - `CLAUDE_TIMEOUT_MS = 120_000`
- Note: `AiJsonOptions` and `AiJsonResult` are defined in Task 2, so `claudeCall.ts` imports types from `aiCall.ts`. To avoid a cycle, put the two interfaces in a new tiny `aiTypes.ts`, imported by both files.

- [ ] **Step 1: Write failing tests.** Use a local `http.createServer` fake standing in for `/v1/messages`, passed as `baseURL`.
  - `parses a plain JSON reply`: text `{"a":1}` gives `content` equal to `{ a: 1 }`.
  - `parses JSON inside a code fence or after a sentence`: `'Here:\n```json\n{"a":1}\n```'` gives `{ a: 1 }`.
  - `returns null content for a reply with no JSON object`.
  - `sends model, system with cache_control, effort low, fallbacks default, the beta header, and no temperature`: assert on the captured request body and the `anthropic-beta` header.
  - `max_tokens is the caller's plus the thinking room`.
  - `counts tokens and records usage`: usage `{input_tokens:100, cache_read_input_tokens:50, output_tokens:20}` gives `tokens === 170`, and `recordAiUsage` is called with `prompt_tokens: 150` and `completion_tokens: 20` (spy on `../../lib/aiUsage.js`).
  - `throws ClaudeLimitError('credit') on a 400 credit-balance error, and the message has no key`.
  - `throws ClaudeLimitError('rate') on a 429 after retries`: the fake always answers 429, and `CLAUDE_MAX_RETRIES` is overridden to 0 through deps for speed.
  - `a refusal stop reason returns null content`.
  - `an aborted signal rejects`.
- [ ] **Step 2: Run** `cd backend && npx vitest run tests/unit/features/evidence/claudeCall.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement.**
  - `npm i @anthropic-ai/sdk`.
  - Build one client per (key, baseURL), cached in a Map, with `maxRetries` and `timeout` from config.
  - Map SDK errors:
    - `Anthropic.RateLimitError` → `ClaudeLimitError('rate')`;
    - `Anthropic.BadRequestError` whose message matches `/credit balance/i` → `ClaudeLimitError('credit')`;
    - any other `Anthropic.APIError` → `new Error(\`Claude request failed with status ${status}\`)`.
  - Read the text blocks joined. `parseJsonReply`: try `JSON.parse` on the trimmed text, else on the first `{` … last `}` slice, else `null`.
  - If the SDK types lack `fallbacks`, build the params as a typed object and cast only that field (`as unknown as ...`), with a one-line comment.
- [ ] **Step 4: Run the tests.** Expected: PASS. Then `npx tsc --noEmit` clean.
- [ ] **Step 5: Commit** `feat: add a Claude JSON call for the audit AI`.

### Task 2: Dispatcher, setup and limit handling

**Files:**
- Create: `backend/src/features/evidence/aiTypes.ts` (moves `GroqJsonOptions`/`GroqJsonResult` here as `AiJsonOptions`/`AiJsonResult`)
- Modify:
  - `aiCall.ts`: rename `callGroqJson` to `callAiJson`, keep the Groq body as private `callGroqJson`, and dispatch on `opts.model.startsWith('claude-')`.
  - The callers: `appAgent.ts`, `assess.ts`, `claimCheck.ts`, `itemKinds.ts`, `repoTerms.ts`. Rename the import and the `GroqJson*` types.
  - `runnerShared.ts`: `isGroqLimit` also returns true for `ClaudeLimitError`.
  - `index.ts`: add `pickAi(env)`.
  - `routes.ts`, `appRoutes.ts`, `itemKindRoutes.ts`, `repoRoutes.ts`: messages read `'AI assessment is not configured on this server: set CLAUDE_API_KEY or GROQ_API_KEY.'`
  - `scripts/runAppAudit.ts`: use `CLAUDE_API_KEY` and the Claude model when it is set and `--key-env` is absent.
- Test: `backend/tests/unit/features/evidence/aiPick.test.ts`, plus updating any test that imports `callGroqJson` (grep `tests/`).

**Interfaces:**
- Consumes: `callClaudeJson`, `ClaudeLimitError` (Task 1).
- Produces:
  - `callAiJson(opts: AiJsonOptions): Promise<AiJsonResult>`
  - `pickAi(env): { provider: 'claude' | 'groq' | null; apiKey: string; model: string }`, exported from `index.ts`.

- [ ] **Step 1: Write failing tests.**
  - `pickAi`:
    - a Claude key gives `claude` and `claude-sonnet-5-5`;
    - `EVIDENCE_CLAUDE_MODEL` overrides it;
    - only a Groq key gives `groq` and `DEFAULT_EVIDENCE_MODEL` (or `EVIDENCE_GROQ_MODEL`);
    - neither key gives `null` with an empty key;
    - a Claude key wins over Groq.
  - `callAiJson` routes `claude-*` to the Claude path and others to Groq. Mock both modules with `vi.mock`.
  - `isGroqLimit(new ClaudeLimitError('credit'))` is true.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** In the setup function, `aiConfigured` becomes `provider !== null`. Log `[evidence] AI: <provider> (<model>)` once.
- [ ] **Step 4: Run** the new tests, then `npx vitest run tests/unit/features/evidence tests/security/features/evidence`, and `npx tsc --noEmit`. Expected: all pass.
- [ ] **Step 5: Commit** `feat: use Claude for the audit AI when its key is set, Groq otherwise`.

### Task 3: Own-Chrome mode in the browser layer

**Files:**
- Modify: `backend/src/features/evidence/browser.ts`
  - export `isOwnChrome(): boolean`, which is true when `BROWSER_WS_ENDPOINT` is set and `BROWSER_OWN_CHROME === 'on'`;
  - add `ownBrowser` to `GuardedContextOptions` and `RouteSetup`;
  - change `createGuardedContext`, `guardRoute` and `gotoGuarded`.
- Modify: `backend/src/features/evidence/appSession.ts`. Where the context is created, pass `ownBrowser: isOwnChrome()`. This is the only call site for app runs; page captures keep server-side fetching.
- Test: `backend/tests/unit/features/evidence/browser.ownChrome.test.ts`

**Interfaces:**
- Produces: `isOwnChrome()` and `GuardedContextOptions.ownBrowser?: boolean`, used by Task 4.

Behavior when `ownBrowser` is true:
- `newContext` gets no `userAgent`.
- `guardRoute`: media is aborted as today, and local schemes continue. Otherwise, check with `guardFor(setup, request)`:
  - refused → `recordViolations` + `abort('blockedbyclient')`;
  - allowed → `route.continue()`.
- `gotoGuarded`: check the URL with the guard; refused → blocked. Otherwise `page.goto` directly. The existing `refusalInRedirectChain`, `chrome-error:` and final-URL checks run unchanged.

- [ ] **Step 1: Write failing tests.** Start a Playwright Chromium with `--remote-debugging-port=<free port>` and `connectOverCDP`, as the existing pattern in `tests/unit/features/evidence/capture.test.ts:726` does. Use the `socialApp` fixture server and a guard allowing only it. Tests:
  - `the page's request reaches the server with Chrome's own user agent, not SafetyAuditEvidenceBot`: the fixture records the UA header.
  - `a refused address is never requested`: the fixture counts hits on a second server the guard refuses.
  - `a redirect to a refused address is recorded and gotoGuarded returns blocked`: a fixture route answers 302 to the refused host.
  - `without ownBrowser, requests still go through Node as before`: the UA equals `USER_AGENT`.
  - `isOwnChrome needs both settings`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** as described above. Update the doc comments on `LOCKED_DOWN_BROWSER_ARGS` and `createGuardedContext`: own-Chrome mode accepts that redirect hops and WebSockets are seen, not prevented, and is only for a Chrome on the auditor's own computer.
- [ ] **Step 4: Run** the new file, then the evidence unit and security folders. Expected: all pass.
- [ ] **Step 5: Commit** `feat: let the app audit run in the auditor's own Chrome`.

### Task 4: Wait for a person at a bot check, and the start script

**Files:**
- Modify: `backend/src/features/evidence/appCheck.ts`. Add the dep `blockWait?: { maxMs: number; pollMs: number }`. In the block branch, before recording `blocked`, poll `readView()` every `pollMs` until `detectBlock` is null or `maxMs` has passed. If it clears, record a `done` step with the detail `'A bot check showed; it cleared (a person may have solved it) and the check carried on.'`, then continue the loop.
- Modify: `backend/src/features/evidence/appRunner.ts:205`. Pass `blockWait: isOwnChrome() ? { maxMs: APP_BLOCK_WAIT_MS, pollMs: APP_BLOCK_POLL_MS } : undefined`.
- Modify: `config.ts`. Add `APP_BLOCK_WAIT_MS = 120_000`, `APP_BLOCK_POLL_MS = 2_000` and `AUDIT_CHROME_PROFILE_DIR = '.audit-chrome-profile'`.
- Create: `backend/scripts/startAuditChrome.ts`. It:
  - finds Chrome in the standard Windows, macOS and Linux paths, or uses `CHROME_PATH`;
  - spawns it detached with `--remote-debugging-port=9222 --user-data-dir=<backend>/.audit-chrome-profile --no-first-run`;
  - prints `BROWSER_WS_ENDPOINT=http://127.0.0.1:9222` and `BROWSER_OWN_CHROME=on`.
- Modify: `backend/package.json`, adding the script `"audit-chrome": "npx tsx scripts/startAuditChrome.ts"`.
- Modify: the root or backend `.gitignore`, adding `.audit-chrome-profile/`.
- Test: `backend/tests/unit/features/evidence/appCheck.blockWait.test.ts`. Use a fixture page `/checking` whose title is "Just a moment..." and which swaps to normal content after a delay, or never.

- [ ] **Step 1: Write failing tests.**
  - `waits for a bot check that clears, records it, and the AI carries on`: the swap happens after 600 ms, `blockWait` is `{maxMs: 3000, pollMs: 100}`, a later prompt view is the normal page, and no `blocked` outcome appears.
  - `stops as blocked when the check never clears within the wait`: `maxMs` is 500, so the outcome is `stoppedBy`, the same as today.
  - `without blockWait, stops at once as before`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** the poll loop with `signal` respected, and the script.
- [ ] **Step 4: Run** the new tests, the evidence unit and security folders, and `tsc`. Also check the script by hand, then close Chrome: `npm run audit-chrome` prints both lines, and Chrome opens with the audit profile.
- [ ] **Step 5: Commit** `feat: wait for a person at a bot check in own-Chrome mode, and add the audit Chrome starter`.

### Task 5: Paid real run (only after the user approves the cost)

- [ ] Put the two own-Chrome lines in `backend/.env` (the user's file; ask first), then start Chrome with `npm run audit-chrome`.
- [ ] Run `npx tsx scripts/runAppAudit.ts --project b1604055-d69b-4173-8390-8e379035b118 --only 548087c2,ac480f84,ae28ced9`, which uses Claude because `CLAUDE_API_KEY` is set.
- [ ] Expected: N-5 answers "yes". Sum the `[ai-usage]` lines and work out the dollar cost at $2/$10 per million tokens.
- [ ] Remove any `scripts/_*.ts` scratch files.
