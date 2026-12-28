/**
 * Whether an account's sign-in still works. `confirmSignedIn`: the app's start page is opened in two fresh sessions, one with
 * the sign-in and one without, and the two pages are compared; it types nothing and presses nothing. `ensureSignedIn`: the same
 * question about an account a run has just opened, which is then signed in. Neither costs an AI call.
 */
import { setTimeout as sleep } from 'node:timers/promises'
import type { Browser } from 'playwright'
import { wait } from '../../lib/groq.js'
import { CONNECTED, judgeOwnPage, looksSignedIn, plainNameOf, showsSignInForm, SIGNED_OUT, unsure, wayToSignIn, type SignInCheck } from './appConnection.js'
import { detectBlock } from './appSafetyBlock.js'
import { createSessionPool, type AppSession, type AppSessionPool } from './appSession.js'
import type { SavedSignIn, SavedSignInStore } from './appSignIn.js'
import type { AppElement, AppSource, AppView, TestAccount } from './appTypes.js'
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

/**
 * Both pages are looked at a second time, because an app may draw its log-in late, or take it away once it knows the account.
 * One after the other: together with the sign-in window, an app's three pages were too much for a small server. The sign-in is
 * read before its page closes, as the app left it.
 */
async function comparePages(pools: Pools, accountId: string, secondLookMs: number): Promise<ConfirmedSignIn> {
  const own = await pools.own.open(accountId)
  if (showsSignInForm(await own.read())) {
    await sleep(secondLookMs)
    if (showsSignInForm(await own.read())) return { ...SIGNED_OUT, signIn: null }
  }
  await sleep(secondLookMs)
  const ownView = await own.read()
  const ownError = answeredWithError(own, ownView)
  const signIn = await pools.own.signInOf(accountId)
  await pools.own.closeAll()
  if (ownError !== null) return { ...ownError, signIn }

  const visitor = await pools.visitors.open(accountId)
  await sleep(secondLookMs)
  const visitorView = await visitor.read()
  const seen = answeredWithError(visitor, visitorView) ?? looksSignedIn(visitorView, ownView)
  return { ...seen, signIn: seen.state === 'signed_out' ? null : signIn }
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
    return seen.state === 'signed_out' ? seen : { ...seen, signIn: seen.signIn ?? signIn }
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

export interface VisitorPageInput {
  browser: Browser
  baseGuard: UrlGuard
  app: AppSource
  /** Any test account: it is opened without its sign-in. */
  account: TestAccount
  secretKey: Buffer
  signal: AbortSignal
  aborted: Promise<null>
  secondLookMs?: number
}

/**
 * The app's start page as a visitor gets it, for comparing accounts' pages with. It is opened when it is first asked for, once, and
 * closed at once. Null when it can't be had or says nothing about visitors: a bot check, or an error.
 */
export function createVisitorPage({ account, app, secondLookMs = SECOND_LOOK_MS, ...input }: VisitorPageInput): () => Promise<AppView | null> {
  async function open(): Promise<AppView | null> {
    const pool = createSessionPool({ ...input, app, accounts: [account], borrowProfile: false })
    try {
      const session = await pool.open(account.id)
      await wait(secondLookMs, input.signal)
      const view = await session.read()
      return answeredWithError(session, view) === null && detectBlock(view) === null ? view : null
    } catch (err) {
      logCaptureFailure("Could not open the app's start page as a visitor", redactUrl(app.appUrl), err instanceof Error ? err.name : 'error')
      return null
    } finally {
      await pool.closeAll()
    }
  }
  let page: Promise<AppView | null> | undefined
  return () => (page ??= open())
}

export interface EnsureInput {
  /** The account's page as it opened. */
  view: AppView
  /** Reads the page in use again. Null when it can't be read. */
  read(): Promise<AppView | null>
  /** Two looks said that the app asks the account to log in. Called before anything is pressed or typed, as the pages from here on are no pages of the account. */
  onSignedOut(): void
  /** Presses a button or link of the page in use, and gives the page after it. */
  press(el: AppElement): Promise<AppView | null>
  /** Types the account's login name and password into the form in view, if there is one, and sends it. Returns whether the app let the account in. */
  signIn(): Promise<boolean>
  visitor(): Promise<AppView | null>
  secondLookMs: number
  signal: AbortSignal
}

/** The most buttons or links pressed on the way to the form: "Log in", a list of ways to log in, and the one by login name. */
const STEPS_TO_FORM = 3

async function goToForm(from: AppView, { press, signal }: Pick<EnsureInput, 'press' | 'signal'>): Promise<void> {
  let at: AppView | null = from
  let tried: ReadonlySet<string> = new Set()
  for (let i = 0; i < STEPS_TO_FORM && at !== null && !at.hasPasswordField && !signal.aborted; i++) {
    const way = wayToSignIn(at, tried)
    if (way === null) return
    tried = new Set(tried).add(plainNameOf(way))
    at = await press(way)
  }
}

/**
 * Whether an account that should be signed in is, and signs it in where the app asks it to log in. A page is believed only at a second
 * look, as an app may draw its log-in before it knows the account. `unsure`: the page doesn't tell, and nothing was typed.
 */
export async function ensureSignedIn(input: EnsureInput): Promise<SignInCheck> {
  const { view, read, visitor, signal } = input
  const first = await judgeOwnPage(view, visitor)
  if (first.state === 'connected') return first
  await wait(input.secondLookMs, signal).catch(() => undefined)
  const again = (await read()) ?? view
  const second = await judgeOwnPage(again, visitor)
  if (second.state !== 'signed_out' || signal.aborted) return second
  input.onSignedOut()
  await goToForm(again, input)
  if (signal.aborted) return second
  if (await input.signIn()) return CONNECTED
  // The app's "Log in" leads an account that is signed in after all to its own pages. A list of ways to log in is none of them.
  const last = await read()
  const isOwnPage = last !== null && wayToSignIn(last, new Set()) === null && (await judgeOwnPage(last, visitor)).state === 'connected'
  return isOwnPage ? CONNECTED : second
}
