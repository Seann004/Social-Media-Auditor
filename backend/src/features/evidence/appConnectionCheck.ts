/**
 * Whether an account's sign-in still works: the app's start page is opened in two fresh sessions, one with the sign-in and
 * one without, and the two pages are compared. It costs no AI call, types nothing and presses nothing.
 */
import { setTimeout as sleep } from 'node:timers/promises'
import type { Browser } from 'playwright'
import { looksSignedIn, showsSignInForm, SIGNED_OUT, unsure, type SignInCheck } from './appConnection.js'
import { createSessionPool, type AppSession, type AppSessionPool } from './appSession.js'
import type { SavedSignIn, SavedSignInStore } from './appSignIn.js'
import type { AppSource, AppView, TestAccount } from './appTypes.js'
import { watchAbort, withinTimeout } from './browser.js'
import { logCaptureFailure } from './captureLog.js'
import { CONNECTION_CHECK_TIMEOUT_MS, SECOND_LOOK_MS } from './config.js'
import { redactUrl } from './secrets.js'
import type { UrlGuard } from './urlGuard.js'

export interface ConfirmInput {
  browser: Browser
  baseGuard: UrlGuard
  app: AppSource
  account: TestAccount
  secretKey: Buffer
  signIn: SavedSignIn
  secondLookMs?: number
  timeoutMs?: number
}

/** `signIn`: the sign-in as the app left it, which may have been renewed. Null when the account is signed out. */
export type ConfirmedSignIn = SignInCheck & { signIn: SavedSignIn | null }

const NOT_LOADED = "The app's page didn't load on this server."

interface Pools {
  own: AppSessionPool
  visitors: AppSessionPool
}

/** A page the app answered with an error says nothing about the account, unless it is the sign-in form. */
function answeredWithError(session: AppSession, view: AppView): SignInCheck | null {
  const { openedStatus } = session
  if (openedStatus === null || openedStatus < 400 || showsSignInForm(view)) return null
  return unsure(`The app answered with an error (${openedStatus}), so SafetyAudit can't tell.`)
}

/** Both pages are looked at a second time, because an app may draw its log-in late, or take it away once it knows the account. */
async function comparePages(pools: Pools, accountId: string, secondLookMs: number): Promise<SignInCheck> {
  const own = await pools.own.open(accountId)
  if (showsSignInForm(await own.read())) {
    await sleep(secondLookMs)
    if (showsSignInForm(await own.read())) return SIGNED_OUT
  }
  const visitor = await pools.visitors.open(accountId)
  await sleep(secondLookMs)
  const ownView = await own.read()
  const visitorView = await visitor.read()
  return answeredWithError(own, ownView) ?? answeredWithError(visitor, visitorView) ?? looksSignedIn(visitorView, ownView)
}

/** Opens the app with this sign-in and says whether the account is signed in. Never throws: what goes wrong is `unsure`. */
export async function confirmSignedIn(input: ConfirmInput): Promise<ConfirmedSignIn> {
  const { account, app, signIn } = input
  const abort = new AbortController()
  const watch = watchAbort(abort.signal)
  const poolWith = (signIns?: SavedSignInStore): AppSessionPool =>
    createSessionPool({
      browser: input.browser,
      baseGuard: input.baseGuard,
      app,
      accounts: [account],
      secretKey: input.secretKey,
      signal: abort.signal,
      aborted: watch.aborted,
      signIns,
      // Without it the page would show a visitor, and the account would look signed out.
      needsSavedSignIn: true,
      borrowProfile: false,
    })
  // The renewed sign-in is handed back, never saved from here.
  const pools: Pools = { own: poolWith({ load: async () => signIn, save: async () => false }), visitors: poolWith() }
  const check = async (): Promise<ConfirmedSignIn> => {
    const seen = await comparePages(pools, account.id, input.secondLookMs ?? SECOND_LOOK_MS)
    return { ...seen, signIn: seen.state === 'signed_out' ? null : ((await pools.own.signInOf(account.id)) ?? signIn) }
  }
  try {
    return await withinTimeout(check(), input.timeoutMs ?? CONNECTION_CHECK_TIMEOUT_MS, 'Checking the sign-in')
  } catch (err) {
    // Only the kind of error: its message could hold a cookie or a stored value.
    logCaptureFailure('Could not check a sign-in', redactUrl(app.appUrl), err instanceof Error ? err.name : 'error')
    return { ...unsure(NOT_LOADED), signIn }
  } finally {
    abort.abort()
    await Promise.all([pools.own.closeAll(), pools.visitors.closeAll()])
    watch.stop()
  }
}
