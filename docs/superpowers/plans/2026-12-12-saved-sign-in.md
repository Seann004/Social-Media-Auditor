# Saved sign-in per test account, and judge rule 10: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each test account keeps its own app sign-in between checks and runs, encrypted. The judge counts "not available at all to an age group" as "off by default" for that age.

**Architecture:** The new `appSignIn.ts` holds the pure parts: which cookies to keep, sealing and opening them, and the store built over the repository. The session pool takes an optional `SavedSignInStore`. It loads cookies into a fresh (not borrowed) context before the first page opens, and saves the context's cookies in `closeAll`. The repository gets two methods on a new column, kept out of `TestAccount` so it can never reach a view. The account edit route clears the column on a login name or password change. The judge gets rule 10, and the version moves to v5.

**Tech Stack:** TypeScript, Playwright, Supabase, vitest.

**Spec:** the approved plain-language plan at `~/.claude/plans/jiggly-strolling-popcorn-of-666f866c-0539-44ef-a8ea-3aaa9fce3e98.md`.

## Global Constraints
- Encrypt with `encryptSecret` and `decryptSecret` from `src/features/evidence/secrets.ts`. The additional authenticated data is `` `${secretAad(projectId, accountId)}#sign-in` ``, so a password blob never opens as a sign-in and a sign-in never opens as a password.
- Keep only cookies whose domain is in the app's scope: `isInAppScope(\`https://${domain without leading dot}/\`, appUrl, loginDomains)` from `appGuard.ts`.
- Saving or loading never throws into a run. On a failure, log with `logCaptureFailure` (no cookie values) and go on signed out.
- The saved sign-in never appears in `TestAccount`, `TestAccountView`, logs or API answers.
- One-account own-Chrome runs (`borrowProfile`) neither load nor save.

## Review Focus
- A damaged blob, a blob sealed under another key, or one for another account: `openSignIn` returns null and the run goes on.
- An empty cookie list after filtering: save `null` (clear), not an empty sealed list.
- A cookie from a third-party domain, such as an ad tracker: dropped.
- A login name change with no password: still clears.
- A pool closed while an open is still under way: its cookies are saved after it finishes, or skipped, never thrown.

### Task 1: appSignIn.ts (pure logic and store)
**Files:** Create `src/features/evidence/appSignIn.ts`. Test `tests/unit/features/evidence/appSignIn.test.ts`.
**Produces:**
- `SavedCookie` (name, value, domain, path, expires, httpOnly, secure, sameSite);
- `appCookies(cookies: readonly SavedCookie[], appUrl: string, loginDomains: string[]): SavedCookie[]`;
- `sealSignIn(cookies, key, projectId, accountId): string`;
- `openSignIn(blob, key, projectId, accountId): SavedCookie[] | null`, validated with zod;
- `interface SavedSignInStore { load(accountId: string): Promise<SavedCookie[] | null>; save(accountId: string, cookies: readonly SavedCookie[]): Promise<void> }`;
- `createSignInStore(opts: { repo: Pick<AppRepository, 'getSavedSignIn' | 'setSavedSignIn'>; key: Buffer; projectId: string; app: AppSource }): SavedSignInStore`.
- [ ] Failing tests: round trip; tracker cookie dropped; another key, another account or a password AAD returns null; damaged JSON returns null; save of an empty filtered list calls `setSavedSignIn(id, null)`; a repository error in save or load is swallowed.
- [ ] Implement, then green.

### Task 2: repository column
**Files:**
- `src/features/evidence/appRepository.ts`: interface gets `getSavedSignIn(accountId): Promise<string | null>` and `setSavedSignIn(accountId, blob: string | null): Promise<void>`;
- `memoryAppRepository.ts` and `supabaseAppRepository.ts`: implement them (column `signInCiphertext`);
- `supabase/migrations/011_test_account_sign_in.sql`: `alter table "Evidence_Test_Account" add column if not exists "signInCiphertext" text;`.
**Tests:** `tests/unit/features/evidence/appRepository.test.ts` (memory version): set, get, clear; an unknown account reads null; the account view and `TestAccount` keys don't include it.

### Task 3: session pool load and save
**Files:** `src/features/evidence/appSession.ts`: `SessionPoolOptions.signIns?: SavedSignInStore`; `createSession` adds the loaded cookies before `newPage` when not borrowing; `closeAll` saves each opened non-borrowed context's cookies before `end()`.
**Tests:** `tests/unit/features/evidence/appSession.signIn.test.ts`, using the fake social app world:
- teen signs in, `closeAll` saves the `sid` cookie;
- a new pool with that store opens teen already signed in, with no new login attempt;
- a store whose `load` throws still opens the account signed out;
- with no `signIns`, behaviour is as today.

### Task 4: runner and route
**Files:**
- `appRunner.ts`: `signIns: createSignInStore({ repo: app.appRepo, key: secretKey, projectId: ctx.run.projectId, app: source })`;
- `appRoutes.ts` PATCH: after a successful update, `setSavedSignIn(id, null)` when `password !== undefined` or `fields.loginName !== undefined && fields.loginName !== current.loginName`.
**Tests:**
- `tests/integration/features/evidence/appRoutes.signIn.test.ts`: cleared on a password change; cleared on a login change; kept on a label-only edit; never in any response body;
- `appRunner` test: the pool gets a store (via the fake world).

### Task 5: judge rule 10
**Files:** `src/features/evidence/assess.ts` (rule 10 after rule 9) and `config.ts` (`APP_PROMPT_VERSION = 'app-evidence-v5'`).
**Rule text:** `10. When a page states that a feature is not available at all to an age group (for example "accounts under 16 don't have direct messaging"), that is enough for "yes" on an item asking whether the feature is off, disabled or restricted by default for that age group; quote that sentence. It says nothing about other age groups.`
**Tests:** `tests/unit/features/evidence/assess.rule10.test.ts`: the text is present, scoped to the age group and calls for a quote; the version is v5. Update the v4 pin in `assess.accounts.test.ts`.

### Task 6: verify
- Both full suites and both type checks.
- Code review.
- Migration 011 run by the user.
- Browser check of the account form and the API responses (no `signInCiphertext`).
- Commit.
