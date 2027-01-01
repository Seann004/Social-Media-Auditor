import { createHash } from 'node:crypto'
import type { Browser, CDPSession, Page, Request } from 'playwright'
import { isLogInPage } from './appConnection.js'
import { inAppScope, putSignIn, takeSignIn, type SavedSignIn, type SavedSignInStore } from './appSignIn.js'
import { createAppGuard, createWaitingGuard, isInAppScope } from './appGuard.js'
import { isWorldAlive, livePictureMasked, readAppView, screenshotMasked, withMasks } from './appRead.js'
import type { LivePicture } from './liveRun.js'
import {
  isPageChanged,
  PAGE_CHANGED,
  perform,
  REFUSED_ADDRESS,
  type ActionEnv,
  type ActionResult,
  type SessionAction,
} from './appSessionActions.js'
import { shownAddress } from './appSessionUrl.js'
import { trackRequests, waitForSteadyPage } from './appSettle.js'
import type { AppSource, AppView, TestAccount } from './appTypes.js'
import {
  gotoGuarded,
  isMainFrameNavigation,
  isTimeoutError,
  isOwnChrome,
  openRunContext,
  setLookOnly,
  waitForNetworkIdle,
  isClosedError,
  withinTimeout,
  type GuardedNavigation,
  type RunContext,
} from './browser.js'
import { logCaptureFailure } from './captureLog.js'
import {
  APP_ACTION_TIMEOUT_MS,
  APP_EASE_MEMORY_MS,
  APP_ERROR_PAGE_MS,
  APP_LOGIN_FAILURES_BEFORE_UNUSABLE,
  APP_NETWORK_IDLE_WAIT_MS,
  APP_SETTLE_MS,
} from './config.js'
import { photographQuote as photographQuoteInWorld } from './highlight.js'
import type { IsolatedWorld } from './pageRead.js'
import { redactUrl } from './secrets.js'
import type { UrlGuard } from './urlGuard.js'

export type { ActionResult } from './appSessionActions.js'

export interface AccountRunState {
  readonly loginFailures: number
  readonly unusable: string | null
}

export interface SessionPoolOptions {
  browser: Browser
  baseGuard: UrlGuard
  app: AppSource
  accounts: TestAccount[]
  secretKey: Buffer
  signal: AbortSignal
  aborted: Promise<null>
  /** Each account's own saved sign-in: loaded into its fresh session, saved by saveSignIns. Not used with a borrowed profile. */
  signIns?: SavedSignInStore
  /**
   * Whether an account isn't opened when its saved sign-in can't be put back: as a visitor it would look signed out by the app.
   * Default: only a connected account isn't.
   */
  needsSavedSignIn?: boolean
  /** False: never the audit Chrome's own profile, whose sign-in isn't saved. Default: as createSession says. */
  borrowProfile?: boolean
  /** Which addresses count as a bot-check provider's, allowed only while the run waits at a check. Default: isCaptchaProviderUrl. */
  captchaProvider?: (url: string) => boolean
  /** How tall each account's window is, in pixels. Default: the browser's own size. */
  windowHeight?: number
}

export interface AppSession {
  account: TestAccount
  page: Page
  /** What the app's address answered with when the session opened it, such as 200 or 429. Null when the browser can't say. */
  openedStatus: number | null
  read(): Promise<AppView>
  execute(action: SessionAction): Promise<ActionResult>
  screenshot(): Promise<Buffer | null>
  gotoInApp(url: string): Promise<GuardedNavigation>
  photographQuote(quote: string): Promise<Buffer | null>
  /** Runs `use` while nothing the page tries to send leaves the browser (see appLookOnly.ts). The page is left empty, whatever happens. */
  lookOnly(use: () => Promise<void>): Promise<void>
  /** The live address with typed credentials and secret parameters hidden: the only form of the live address that leaves the session. */
  currentUrl(): string
  /** A masked picture of the page for the live view, never stored. */
  livePicture(): Promise<LivePicture | null>
}

export interface AppSessionPool {
  open(accountId: string): Promise<AppSession>
  /** Null also while the account rests. */
  get(accountId: string): AppSession | null
  /** The account's session, its page opened again when it rests. Null when this run never opened the account. */
  reopened(accountId: string): Promise<AppSession | null>
  /**
   * Saves the sign-ins as saveSignIns does, and closes the page of every open account, since an app's page is the largest thing a
   * run holds in memory. `open` gives it a new page at the app's address, signed in by its cookies and stored data (what an app
   * keeps for one tab only is gone). In the auditor's own Chrome the pages stay open. Never rejects.
   */
  rest(): Promise<void>
  stateOf(accountId: string): AccountRunState
  noteLoginFailure(accountId: string): AccountRunState
  /** Marks the account unusable for the rest of the run at once, with this reason; an earlier reason is kept. */
  markUnusable(accountId: string, reason: string): AccountRunState
  /** Whether the account was last seen signed in. Only then is its sign-in saved. Reading the app's log-in page notes that it isn't. */
  noteSignedIn(accountId: string, signedIn: boolean): void
  isSignedIn(accountId: string): boolean
  /** The app's part of the open session's sign-in. Null when it isn't open, borrows Chrome's own profile, or can't be read. */
  signInOf(accountId: string): Promise<SavedSignIn | null>
  /**
   * Saves the sign-in of every open account last seen signed in, unless it is as last saved, or a person stored a newer one
   * meanwhile. Returns the accounts whose sign-in is now stored as it is. Never rejects.
   */
  saveSignIns(): Promise<ReadonlySet<string>>
  /**
   * The run's accounts as they are now, for a run that goes on while accounts are connected. The session of an account left out is
   * closed as closeAll does, and what is known of it stays. One that a person connected again starts anew: its session is closed
   * without saving, and why it couldn't be used is forgotten. Never rejects.
   */
  renew(accounts: readonly TestAccount[]): Promise<void>
  resetAll(): Promise<void>
  /** Saves the sign-ins as saveSignIns does, then closes every session. */
  closeAll(): Promise<void>
  /** While the run waits at a check: let every session of the run load bot-check providers' pages, or stop it. */
  allowCaptchaProviders(on: boolean): void
}

const OUTSIDE_APP = 'The app moved to an address outside it, so the page was left.'
const LINK_OUTSIDE = 'The link led outside the app, so it was not followed.'
const NOT_LOADED = 'The page could not be loaded.'
const STILL_LOADING = 'The page was still loading.'

/** Whether a done action's result says the page had not settled: what it shows may still change. */
export function wasStillLoading(result: { ok: boolean; detail: string }): boolean {
  return result.ok && result.detail.endsWith(STILL_LOADING)
}
const TOOK_TOO_LONG = 'The action took too long, so it was given up.'
const FAILED = 'The action could not be carried out.'
const UNUSABLE_REASON = 'signing in failed twice'

/** Chrome's own page for an address that didn't load. */
const isErrorPage = (url: URL | string): boolean => String(url).startsWith('chrome-error:')

interface OpenSession {
  session: AppSession
  context: RunContext
  /** Whether the session uses the auditor's own Chrome profile, which keeps its own sign-in. */
  borrowed: boolean
  /** The app's part of the session's sign-in, as it is now. */
  signIn(): Promise<SavedSignIn>
  /** Takes the session back to the app address. */
  reset(): Promise<void>
  /** What was typed to sign in: hidden in everything that leaves the session, also on a page that is opened later. */
  typedSoFar(): readonly string[]
}

function describeFailure(err: unknown, address: string): ActionResult {
  if (isPageChanged(err)) return { ok: false, detail: PAGE_CHANGED }
  if (isTimeoutError(err)) return { ok: false, detail: TOOK_TOO_LONG }
  // Only the kind of error: its message could hold text that was typed.
  logCaptureFailure('An action failed', address, err instanceof Error ? err.name : 'error')
  return { ok: false, detail: FAILED }
}

/** Only the kind of error: its message could hold a cookie or a stored value. */
function logSignInFailure(what: string, app: AppSource, err: unknown): void {
  logCaptureFailure(what, redactUrl(app.appUrl), err instanceof Error ? err.name : 'error')
}

/** Puts the account's saved sign-in into its fresh context. When that fails, the session stays signed out, or isn't opened (`needsSavedSignIn`). */
async function loadSignIn(opts: SessionPoolOptions, context: RunContext, account: TestAccount): Promise<void> {
  if (opts.signIns === undefined) return
  try {
    const signIn = await opts.signIns.load(account.id)
    if (signIn !== null) await withinTimeout(putSignIn(context.context, signIn), APP_ACTION_TIMEOUT_MS, 'Putting a sign-in back')
  } catch (err) {
    logSignInFailure('Could not load a saved sign-in', opts.app, err)
    if (opts.needsSavedSignIn ?? account.connection === 'connected') throw new Error(`The saved sign-in of ${account.label} could not be put back.`)
  }
}

async function createSession(opts: SessionPoolOptions, guard: UrlGuard, account: TestAccount): Promise<OpenSession> {
  const { app, signal } = opts
  // In the auditor's own Chrome, a single test account uses that Chrome's own profile, so a sign-in the auditor made
  // there once (with any emailed code an app asks a new device for) carries over. A connected account has its own saved
  // sign-in instead, and so do two or more accounts: each a fresh context, never sharing cookies.
  const borrowed = isOwnChrome() && opts.accounts.length === 1 && opts.borrowProfile !== false && account.connection !== 'connected'
  // Files may come from any host the base guard allows; documents only from the app's scope (ruling A28).
  const context = await openRunContext({
    browser: opts.browser,
    guard: opts.baseGuard,
    documentGuard: guard,
    signal,
    aborted: opts.aborted,
    timeoutMs: APP_ACTION_TIMEOUT_MS,
    logUrl: redactUrl(app.appUrl),
    followPageRedirects: true,
    ownBrowser: isOwnChrome(),
    borrowProfile: borrowed,
    windowHeight: opts.windowHeight,
  })
  if (context === null) throw new Error(`Could not open a browser session for ${account.label}.`)
  try {
    if (!borrowed) await loadSignIn(opts, context, account)
    return { ...(await openPage(opts, guard, account, context)), context, borrowed }
  } catch (err) {
    await context.end()
    throw err
  }
}

/** Opens the app's address in a new page of the account's context. A page that can't be opened is closed again. */
async function openPage(
  opts: SessionPoolOptions,
  guard: UrlGuard,
  account: TestAccount,
  context: RunContext,
  typedBefore: readonly string[] = [],
): Promise<Omit<OpenSession, 'context' | 'borrowed'>> {
  const { app } = opts
  const page = await context.newPage()
  try {
    page.setDefaultTimeout(APP_ACTION_TIMEOUT_MS)
    page.on('popup', (popup) => void popup.close().catch(() => undefined))
    const inFlight = trackRequests(page)
    const landed = await gotoGuarded(page, app.appUrl, guard, APP_ACTION_TIMEOUT_MS)
    if (landed.blockedReason !== null) throw new Error(`The app address could not be opened: ${landed.blockedReason}`)
    await waitForSteadyPage(page, inFlight)
    return buildSession(opts, guard, account, page, inFlight, landed.response?.status() ?? null, typedBefore)
  } catch (err) {
    await page.close().catch(() => undefined)
    throw err
  }
}

function buildSession(
  opts: SessionPoolOptions,
  guard: UrlGuard,
  account: TestAccount,
  page: Page,
  inFlight: () => number,
  openedStatus: number | null,
  typedBefore: readonly string[],
): Omit<OpenSession, 'context' | 'borrowed'> {
  const { app } = opts
  // Private to the session: the last read's world, and the credentials typed so far.
  let world: IsolatedWorld | null = null
  let typed: readonly string[] = typedBefore

  const inScope = (): boolean => isInAppScope(page.url(), app.appUrl, app.loginDomains)
  const shown = (): string => shownAddress(page.url(), typed)

  // How many main-frame navigations the guard has stopped so far: a stopped link leaves no trace in the address.
  let stopped = 0
  page.on('requestfailed', (request) => {
    if (isMainFrameNavigation(request) && request.failure()?.errorText.includes('ERR_BLOCKED_BY_CLIENT')) stopped += 1
  })

  // Main-frame navigations that have started and not yet finished, to tell a slow page from a click that did nothing.
  let loading: ReadonlySet<Request> = new Set()
  const finished = (request: Request): void => {
    loading = new Set([...loading].filter((other) => other !== request))
  }
  page.on('request', (request) => {
    if (isMainFrameNavigation(request)) loading = new Set([...loading, request])
  })
  page.on('requestfinished', finished)
  page.on('requestfailed', finished)

  const env: ActionEnv = {
    page,
    guard,
    app,
    account,
    secretKey: opts.secretKey,
    world: () => world,
    remember: (secret) => {
      typed = typed.includes(secret) ? typed : [...typed, secret]
    },
  }

  /**
   * The new document is waited for, then the network, then a moment for the page to settle; then,
   * for a page drawn by script, until what it shows is steady (a click's navigation can start after
   * the first checks, which would otherwise read the new page blank).
   */
  async function stabilise(before: string): Promise<void> {
    if (page.url() !== before) await page.waitForLoadState('domcontentloaded')
    await waitForNetworkIdle(page, APP_ACTION_TIMEOUT_MS, APP_NETWORK_IDLE_WAIT_MS)
    const settling = page.url()
    await page.waitForTimeout(APP_SETTLE_MS)
    if (page.url() !== settling) await page.waitForLoadState('domcontentloaded')
    await waitForSteadyPage(page, inFlight)
  }

  /**
   * The action has been carried out: waiting for the page has its own budget, and running out of it is
   * not a failure (a false failure invites the AI to do it again).
   */
  async function settle(before: string, done: ActionResult): Promise<ActionResult> {
    try {
      await withinTimeout(stabilise(before), APP_ACTION_TIMEOUT_MS, 'Waiting for the page')
      return loading.size > 0 ? { ok: true, detail: `${done.detail} ${STILL_LOADING}` } : done
    } catch (err) {
      return isTimeoutError(err) ? { ok: true, detail: `${done.detail} ${STILL_LOADING}` } : describeFailure(err, shown())
    }
  }

  let memory: Promise<CDPSession> | null = null
  /** Has the browser give back what the page no longer uses: on a small server it would wait too long with that. Never throws. */
  async function easeMemory(): Promise<void> {
    if (isOwnChrome()) return
    try {
      const ease = async (): Promise<void> => {
        memory ??= page.context().newCDPSession(page)
        const cdp = await memory
        await cdp.send('Memory.simulatePressureNotification', { level: 'critical' })
        await cdp.send('HeapProfiler.collectGarbage')
      }
      await withinTimeout(ease(), APP_EASE_MEMORY_MS, 'Giving memory back')
    } catch (err) {
      memory = null
      if (!isClosedError(err)) logCaptureFailure('Could not give memory back', shown(), err instanceof Error ? err.name : 'error')
    }
  }

  /** Goes back, and failing that to the app address. Bounded, and never throws. */
  async function returnToApp(): Promise<void> {
    const back = async (): Promise<void> => {
      await page.goBack({ waitUntil: 'domcontentloaded', timeout: APP_ACTION_TIMEOUT_MS }).catch(() => null)
      await page.waitForTimeout(APP_SETTLE_MS)
      if (!inScope()) await gotoGuarded(page, app.appUrl, guard, APP_ACTION_TIMEOUT_MS)
    }
    try {
      await withinTimeout(back(), APP_ACTION_TIMEOUT_MS, 'Returning to the app')
    } catch (err) {
      logCaptureFailure('Could not return to the app', shown(), err)
    }
  }

  async function execute(action: SessionAction): Promise<ActionResult> {
    const before = page.url()
    const stoppedBefore = stopped
    let result: ActionResult
    try {
      result = await withinTimeout(perform(env, action), APP_ACTION_TIMEOUT_MS, 'The action')
      if (result.ok) result = await settle(before, result)
    } catch (err) {
      result = describeFailure(err, shown())
    }
    // Looked at too early, the page still seems to be where it was.
    if (action.type === 'open_link' && !result.ok) await page.waitForURL(isErrorPage, { waitUntil: 'commit', timeout: APP_ERROR_PAGE_MS }).catch(() => undefined)
    const linkStopped = stopped > stoppedBefore
    // Chrome's own error page that the guard did not cause. After an opened address, the app would not serve it, so the hint
    // is to click its link; after a click there is nothing better to try, so it only says so.
    if (!linkStopped && isErrorPage(page.url())) {
      await returnToApp()
      // An action that failed already says why.
      if (!result.ok) return result
      return { ok: false, detail: action.type === 'open_link' ? REFUSED_ADDRESS : NOT_LOADED }
    }
    if (inScope()) return linkStopped && result.ok ? { ok: false, detail: LINK_OUTSIDE } : result
    await returnToApp()
    return { ok: false, detail: linkStopped ? LINK_OUTSIDE : OUTSIDE_APP }
  }

  // Reads, step screenshots, close-ups and live pictures take turns: each paints masks and may pause the page's
  // scripts, so one finishing must never lift another's masks or switch scripts back on in the middle of it.
  let turns: Promise<unknown> = Promise.resolve()
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const turn = turns.then(work, work)
    turns = turn.catch(() => undefined)
    return turn
  }

  /** The world of the last read while it is the page's document; otherwise a throwaway one, so that the refs of the last read are left alone. */
  async function withWorld<T>(use: (current: IsolatedWorld) => Promise<T>): Promise<T> {
    if (world !== null && (await isWorldAlive(world))) return use(world)
    const { world: fresh } = await readAppView(page, null, typed)
    try {
      return await use(fresh)
    } finally {
      await fresh.cdp.detach().catch(() => undefined)
    }
  }

  return {
    session: {
      account,
      page,
      openedStatus,
      async read() {
        const read = await withinTimeout(inTurn(() => readAppView(page, world, typed)), APP_ACTION_TIMEOUT_MS, 'Reading the page')
        world = read.world
        return read.view
      },
      async execute(action) {
        const result = await execute(action)
        await easeMemory()
        return result
      },
      async lookOnly(use) {
        const context = page.context()
        setLookOnly(context, true)
        try {
          await use()
        } finally {
          // The document that may still want to send something is gone before anything may be sent again.
          await page.goto('about:blank', { timeout: APP_ACTION_TIMEOUT_MS }).catch(() => page.close())
          setLookOnly(context, false)
        }
      },
      async livePicture() {
        const jpeg = await inTurn(() => withWorld((current) => livePictureMasked(page, current, typed))).catch(() => null)
        const size = page.viewportSize()
        return jpeg === null || size === null ? null : { jpeg, width: size.width, height: size.height }
      },
      screenshot: () =>
        withinTimeout(
          inTurn(() => withWorld((current) => screenshotMasked(page, current, typed))),
          APP_ACTION_TIMEOUT_MS,
          'Taking the screenshot',
        ).catch((err: unknown) => {
          logCaptureFailure('Could not take the screenshot', shown(), err)
          return null
        }),
      async gotoInApp(url) {
        const navigation = await gotoGuarded(page, url, guard, APP_ACTION_TIMEOUT_MS)
        if (!inScope()) await returnToApp()
        else await waitForSteadyPage(page, inFlight)
        await easeMemory()
        return navigation
      },
      async photographQuote(quote) {
        const current = world
        if (current === null) return null
        try {
          const shot = async (): Promise<Buffer | null> =>
            (await isWorldAlive(current))
              ? withMasks(page, current, () => photographQuoteInWorld(current, quote, shown(), APP_ACTION_TIMEOUT_MS), typed)
              : null
          return await withinTimeout(inTurn(shot), APP_ACTION_TIMEOUT_MS, 'Taking the close-up')
        } catch (err) {
          logCaptureFailure('Could not take the close-up', shown(), err)
          return null
        }
      },
      currentUrl: shown,
    },
    // In turn: while a picture is taken the page's scripts are paused, and reading its databases would never end.
    signIn: () =>
      withinTimeout(
        inTurn(async () => inAppScope(await takeSignIn(page.context()), app.appUrl, app.loginDomains)),
        APP_ACTION_TIMEOUT_MS,
        'Reading the sign-in',
      ),
    async reset() {
      // The old document is gone whatever happens next, so the next read opens a new world on whatever page is showing.
      world = null
      const reopened = await gotoGuarded(page, app.appUrl, guard, APP_ACTION_TIMEOUT_MS)
      if (reopened.blockedReason !== null) throw new Error(`The app address could not be reopened: ${reopened.blockedReason}`)
      await waitForSteadyPage(page, inFlight)
    },
    typedSoFar: () => typed,
  }
}

const NEW_STATE: AccountRunState = Object.freeze({ loginFailures: 0, unusable: null })

/** The same map without some of its accounts. */
function without<T>(map: ReadonlyMap<string, T>, leaves: (accountId: string) => boolean): ReadonlyMap<string, T> {
  return new Map([...map].filter(([id]) => !leaves(id)))
}

/** One guarded browser context per test account, each signed in once per run. */
export function createSessionPool(opts: SessionPoolOptions): AppSessionPool {
  // One guard for every session of the run, so one switch opens and closes bot-check providers for all of them.
  const guard = createWaitingGuard(createAppGuard(opts.baseGuard, opts.app.appUrl, opts.app.loginDomains), opts.baseGuard, opts.captchaProvider)
  // The accounts and these maps are replaced, never changed in place.
  let accounts: readonly TestAccount[] = opts.accounts
  /** Every account the run has had, also one that is left out now, as the run last knew it. */
  let known: ReadonlyMap<string, TestAccount> = new Map(accounts.map((account) => [account.id, account]))
  let opening: ReadonlyMap<string, Promise<OpenSession>> = new Map()
  let open: ReadonlyMap<string, OpenSession> = new Map()
  /** The open accounts whose page is closed for now, each with whether its sign-in is stored as it is. */
  let resting: ReadonlyMap<string, boolean> = new Map()
  let states: ReadonlyMap<string, AccountRunState> = new Map()
  let signedIn: ReadonlyMap<string, boolean> = new Map()
  /** A digest of each account's sign-in as last saved. */
  let lastSaved: ReadonlyMap<string, string> = new Map()

  async function readSignIn(opened: OpenSession): Promise<SavedSignIn | null> {
    if (opened.borrowed) return null
    try {
      return await opened.signIn()
    } catch (err) {
      logSignInFailure('Could not read a sign-in', opts.app, err)
      return null
    }
  }

  /** Whether a person stored another sign-in for the account since the run opened it. Null when nobody can say. */
  const wasReplaced = async (accountId: string): Promise<boolean | null> => (await opts.signIns?.replacedSince?.(accountId)) ?? null

  /** Keeps the account's sign-in for its next run, when it was last seen signed in. Returns whether it is now stored. Never rejects. */
  async function saveSignIn(opened: OpenSession): Promise<boolean> {
    const { id } = opened.session.account
    // Nothing changes while it rests, and reading it then would open a page for it.
    if (resting.get(id) === true) return true
    if (opts.signIns === undefined || !isSignedIn(id)) return false
    if ((await wasReplaced(id)) === true) return false
    const signIn = await readSignIn(opened)
    if (signIn === null) return false
    // Saving an empty sign-in clears the stored one: that is done, but there is nothing to sign in with next time.
    const holdsSomething = signIn.cookies.length > 0 || signIn.origins.length > 0
    const digest = createHash('sha256').update(JSON.stringify(signIn)).digest('base64')
    if (lastSaved.get(id) === digest) return holdsSomething
    try {
      if (!(await opts.signIns.save(id, signIn))) return false
      lastSaved = new Map(lastSaved).set(id, digest)
      return holdsSomething
    } catch (err) {
      logSignInFailure('Could not save a sign-in', opts.app, err)
      return false
    }
  }

  const noteSignedIn = (accountId: string, seenSignedIn: boolean): void => {
    signedIn = new Map(signedIn).set(accountId, seenSignedIn)
  }
  const isSignedIn = (accountId: string): boolean => signedIn.get(accountId) === true

  /** The app signed the account out when any page asks it to log in: what its session then holds must not replace the sign-in kept for the next run. */
  function withSignInWatched(opened: OpenSession): OpenSession {
    const { session } = opened
    const read = async (): Promise<AppView> => {
      const view = await session.read()
      if (isLogInPage(view)) noteSignedIn(session.account.id, false)
      return view
    }
    return { ...opened, session: { ...session, read } }
  }

  async function openOne(accountId: string): Promise<OpenSession> {
    const account = accounts.find((candidate) => candidate.id === accountId)
    const rested = resting.has(accountId) ? open.get(accountId) : undefined
    if (rested !== undefined) {
      const { context, borrowed } = rested
      return withSignInWatched({ ...(await openPage(opts, guard, account ?? rested.session.account, context, rested.typedSoFar())), context, borrowed })
    }
    if (account === undefined) throw new Error('That test account is not part of this run.')
    return withSignInWatched(await createSession({ ...opts, accounts: [...accounts] }, guard, account))
  }

  /** Saves these accounts' sign-ins as saveSignIns does, and closes their sessions. */
  async function closeSessions(leaves: (accountId: string) => boolean): Promise<void> {
    // An open still under way finishes first, so that its context is closed too. One that hangs is closed whenever it ends.
    const underWay = [...opening].filter(([id]) => leaves(id)).map(([, pending]) => pending)
    await withinTimeout(Promise.allSettled(underWay), APP_ACTION_TIMEOUT_MS, 'Waiting for the sessions to open').catch(() => {
      for (const late of underWay) void late.then((opened) => opened.context.end()).catch(() => undefined)
    })
    const leaving = [...open].filter(([id]) => leaves(id)).map(([, opened]) => opened)
    open = without(open, leaves)
    opening = without(opening, leaves)
    await Promise.all(leaving.map((opened) => saveSignIn(opened).then(() => opened.context.end())))
    resting = without(resting, leaves)
  }

  /** Whether a person connected the account again since the run last knew it: not when the run itself signed it in. */
  async function isConnectedAgain(account: TestAccount): Promise<boolean> {
    const before = known.get(account.id)
    if (before === undefined || before.connectionCheckedAt === account.connectionCheckedAt) return false
    return (await wasReplaced(account.id)) ?? true
  }

  const stateOf = (accountId: string): AccountRunState => states.get(accountId) ?? NEW_STATE
  const awake = (): OpenSession[] => [...open].filter(([id]) => !resting.has(id)).map(([, opened]) => opened)

  /** Its sign-in is saved first, as the app left it. */
  async function restOne(opened: OpenSession): Promise<void> {
    const { account, page } = opened.session
    const isStored = await saveSignIn(opened)
    resting = new Map(resting).set(account.id, isStored)
    opening = without(opening, (id) => id === account.id)
    await withinTimeout(page.close(), APP_ACTION_TIMEOUT_MS, 'Closing the page').catch((err: unknown) =>
      logCaptureFailure('Could not close the page of a resting account', redactUrl(opts.app.appUrl), err),
    )
  }

  const openSession: AppSessionPool['open'] = async (accountId) => {
    const pending = opening.get(accountId) ?? openOne(accountId)
    if (!opening.has(accountId)) {
      opening = new Map(opening).set(accountId, pending)
      pending.then(
        (opened) => {
          open = new Map(open).set(accountId, opened)
          resting = without(resting, (id) => id === accountId)
        },
        () => {
          opening = without(opening, (id) => id === accountId)
        },
      )
    }
    return (await pending).session
  }

  return {
    open: openSession,
    get: (accountId) => (resting.has(accountId) ? null : (open.get(accountId)?.session ?? null)),
    reopened: async (accountId) => (open.has(accountId) ? openSession(accountId) : null),
    async rest() {
      await Promise.all(awake().map((opened) => (isOwnChrome() ? saveSignIn(opened) : restOne(opened))))
    },
    stateOf,
    noteLoginFailure(accountId) {
      const current = stateOf(accountId)
      const loginFailures = current.loginFailures + 1
      const unusable = current.unusable ?? (loginFailures >= APP_LOGIN_FAILURES_BEFORE_UNUSABLE ? UNUSABLE_REASON : null)
      const next: AccountRunState = { loginFailures, unusable }
      states = new Map(states).set(accountId, next)
      return next
    },
    markUnusable(accountId, reason) {
      const current = stateOf(accountId)
      const next: AccountRunState = { ...current, unusable: current.unusable ?? reason }
      states = new Map(states).set(accountId, next)
      return next
    },
    noteSignedIn,
    isSignedIn,
    async signInOf(accountId) {
      const opened = open.get(accountId)
      return opened === undefined ? null : readSignIn(opened)
    },
    async saveSignIns() {
      const all = [...open.values()]
      const stored = await Promise.all(all.map(saveSignIn))
      return new Set(all.filter((_, i) => stored[i]).map((opened) => opened.session.account.id))
    },
    async renew(next) {
      const isAnew = await Promise.all(next.map(isConnectedAgain))
      const anew: ReadonlySet<string> = new Set(next.filter((_, i) => isAnew[i]).map((account) => account.id))
      const stays: ReadonlySet<string> = new Set(next.map((account) => account.id).filter((id) => !anew.has(id)))
      accounts = next
      known = new Map([...known, ...next.map((account): [string, TestAccount] => [account.id, account])])
      // Not seen signed in: the older sign-in its session still holds isn't saved over the new one.
      for (const id of anew) noteSignedIn(id, false)
      await closeSessions((id) => !stays.has(id))
      states = without(states, (id) => anew.has(id))
    },
    async resetAll() {
      await Promise.all(
        awake().map((opened) =>
          opened.reset().catch((err: unknown) => logCaptureFailure('Could not reset a session', redactUrl(opts.app.appUrl), err)),
        ),
      )
    },
    allowCaptchaProviders: (on) => guard.setProvidersAllowed(on),
    closeAll: () => closeSessions(() => true),
  }
}
