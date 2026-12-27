/**
 * Sign-in windows: an auditor signs a test account in once, by hand, in SafetyAudit's own server browser, shown
 * in the website as a live picture. Done looks whether the account really is signed in, and only then keeps that
 * account's sign-in (sealed, as runs keep it), so later runs start signed in; Cancel, or no input for a while,
 * closes the browser and keeps nothing. SafetyAudit never types, clicks or solves anything here itself: only the
 * auditor's own inputs reach the page. One window per project, kept in this process's memory, like the live-run register.
 */
import { randomUUID } from 'node:crypto'
import type { Browser, Page } from 'playwright'
import type { ConfirmedSignIn } from './appConnectionCheck.js'
import { replayLiveInput, type LiveInput } from './appLiveInput.js'
import { createSessionPool, type AppSession, type AppSessionPool } from './appSession.js'
import type { SavedSignIn, SavedSignInStore } from './appSignIn.js'
import type { AppSource, TestAccount } from './appTypes.js'
import { withinTimeout } from './browser.js'
import type { LivePicture } from './liveRun.js'
import type { UrlGuard } from './urlGuard.js'

/** A window with no input for this long closes by itself, keeping nothing. */
export const SIGN_IN_WINDOW_IDLE_MS = 10 * 60_000
/** A window nobody has asked anything of for this long was left behind: the website keeps asking for the picture of an open one. */
export const SIGN_IN_WINDOW_LEFT_MS = 30_000
/** How long closing waits for an input still under way. */
const LAST_INPUT_MS = 5_000
/** The longest the app may take to open. Until it is open, nothing else can start on the project. */
const OPEN_TIMEOUT_MS = 90_000

export const WINDOW_OPEN = 'A sign-in window is open on this project. Finish or cancel it first.'
export const WINDOW_GONE = 'This sign-in window has closed. Open a new one.'
export const INPUT_FAILED = 'The page could not take that input. Try again.'
const NOBODY_YET = 'Nobody is signed in yet. Sign in on the picture, then press Done.'
const STILL_ASKS = 'The app still asks for a log-in. Finish signing in, then press Done.'
const NOT_SAVED = "The sign-in couldn't be saved. Press Done again."
const KEPT_BY_HAND = "Confirmed by a person. SafetyAudit couldn't check it itself."

export interface SignInWindowInput {
  projectId: string
  account: TestAccount
  app: AppSource
  browser: Browser
  baseGuard: UrlGuard
  secretKey: Buffer
  signIns: SavedSignInStore
  /** Opens the app with this sign-in in a fresh session and says whether the account is signed in there. */
  confirm(signIn: SavedSignIn): Promise<ConfirmedSignIn>
  /** The account's sign-in is kept: writes down that it is connected. `note`: set when only a person could tell. */
  onConnected(note: string | null): Promise<void>
  /** The account is connected and the window has closed, so the account can be opened elsewhere. Must not throw. */
  afterClosed?(): Promise<void>
  idleMs?: number
  openMs?: number
  /** Which addresses count as a bot-check provider's. Default: isCaptchaProviderUrl. */
  captchaProvider?: (url: string) => boolean
}

/**
 * What Done answers. Unless the account is connected, the window stays open and `note` says why. `canKeep`: SafetyAudit
 * can't tell, so a person may say that the account is signed in.
 */
export interface DoneAnswer {
  connected: boolean
  canKeep: boolean
  note: string | null
}

export interface SignInWindow {
  id: string
  projectId: string
  accountId: string
  page(): Page
  picture(): Promise<LivePicture | null>
  /** One input of the auditor's, after any still under way. Typed text is never logged. */
  input(input: LiveInput): Promise<void>
  /**
   * Checks the sign-in; one that works is kept, and the window closes. `keep`: keeps one that SafetyAudit can't tell about
   * too. Pressed again meanwhile, it answers the same.
   */
  done(opts?: { keep?: boolean }): Promise<DoneAnswer>
  /** Closes the browser and keeps nothing. */
  cancel(): Promise<void>
  /** Whether nobody uses it any more: it is closing, or its page was left without closing it. */
  isLeft(): boolean
}

export class SignInWindowBusyError extends Error {
  constructor() {
    super('A sign-in window is already open on this project.')
    this.name = 'SignInWindowBusyError'
  }
}

/** Open windows by id; replaced, never changed in place. */
let windows: ReadonlyMap<string, SignInWindow> = new Map()
/** The window each project holds, until its browser has closed; null while it is still opening. */
let projects: ReadonlyMap<string, SignInWindow | null> = new Map()

const without = <K, V>(map: ReadonlyMap<K, V>, key: K): ReadonlyMap<K, V> => new Map([...map].filter(([k]) => k !== key))
const refuse = (note: string, canKeep = false): DoneAnswer => ({ connected: false, canKeep, note })
const kindOf = (err: unknown): string => (err instanceof Error ? err.name : 'unknown')

export function signInWindowOf(id: string): SignInWindow | null {
  return windows.get(id) ?? null
}

export function signInWindowOfProject(projectId: string): SignInWindow | null {
  return [...windows.values()].find((w) => w.projectId === projectId) ?? null
}

/** The account of the project that somebody is signing in at the moment. A window that was left behind doesn't count. */
export function accountSigningIn(projectId: string): string | null {
  const window = signInWindowOfProject(projectId)
  return window === null || window.isLeft() ? null : window.accountId
}

/**
 * Whether somebody uses a window on the project, or one is still opening. One that was left behind is closed, and one that
 * is closing is waited for, so that neither holds up what comes next.
 */
export async function isWindowInUse(projectId: string): Promise<boolean> {
  const window = projects.get(projectId)
  if (window === undefined) return false
  if (window === null || !window.isLeft()) return true
  await window.cancel()
  return projects.has(projectId)
}

/** Opens a window on the app for this account. Throws SignInWindowBusyError when the project has one already. */
export async function openSignInWindow(input: SignInWindowInput): Promise<SignInWindow> {
  if (projects.has(input.projectId)) throw new SignInWindowBusyError()
  // Held before the first wait, so two opens at once cannot both pass the check.
  projects = new Map(projects).set(input.projectId, null)
  const abort = new AbortController()
  const pool: AppSessionPool = createSessionPool({
    browser: input.browser,
    baseGuard: input.baseGuard,
    app: input.app,
    accounts: [input.account],
    secretKey: input.secretKey,
    signal: abort.signal,
    aborted: new Promise((resolve) => abort.signal.addEventListener('abort', () => resolve(null), { once: true })),
    // The account's earlier sign-in, to start from. Nothing here is noted as signed in, so the pool itself saves nothing.
    signIns: input.signIns,
    // The person signs in anyway.
    needsSavedSignIn: false,
    // A sign-in made in the audit Chrome's own profile would never be saved.
    borrowProfile: false,
    captchaProvider: input.captchaProvider,
  })
  // A person is at this page all the time, so a puzzle the app shows in a frame may load, as while a run waits at a bot check.
  pool.allowCaptchaProviders(true)
  let session: AppSession
  try {
    session = await withinTimeout(pool.open(input.account.id), input.openMs ?? OPEN_TIMEOUT_MS, 'Opening the app')
  } catch (err) {
    // First, because it ends a page that hangs, which closing would wait for.
    abort.abort()
    await pool.closeAll().catch(() => undefined)
    projects = without(projects, input.projectId)
    throw err
  }

  const id = randomUUID()
  const idleMs = input.idleMs ?? SIGN_IN_WINDOW_IDLE_MS
  let idleTimer: ReturnType<typeof setTimeout> | undefined
  let queue: Promise<void> = Promise.resolve()
  let closing: Promise<void> | null = null
  let checking: Promise<DoneAnswer> | null = null
  /** How many clicks and keys the page got. */
  let uses = 0
  /** When somebody last asked for its picture, used its page or pressed Done. */
  let lastAsked = Date.now()
  /** The sign-in the last check couldn't tell about, and the uses of the page before that check. */
  let untold: { signIn: SavedSignIn; uses: number } | null = null

  const close = (): Promise<void> => {
    if (closing !== null) return closing
    clearTimeout(idleTimer)
    windows = without(windows, id)
    closing = (async () => {
      try {
        // A page that hangs never ends its input.
        await withinTimeout(queue, LAST_INPUT_MS, 'The last input').catch(() => undefined)
        await pool.closeAll()
      } catch (err) {
        console.error('Could not close a sign-in window', { projectId: input.projectId, error: kindOf(err) })
      } finally {
        abort.abort()
        projects = without(projects, input.projectId)
      }
    })()
    return closing
  }
  /** The idle limit counts from now. It doesn't count while a sign-in is checked. */
  const resetIdle = (): void => {
    clearTimeout(idleTimer)
    if (checking === null && closing === null) idleTimer = setTimeout(() => void close(), idleMs)
  }

  async function keepSignIn(signIn: SavedSignIn, note: string | null): Promise<DoneAnswer> {
    // Cancelled while it was checked.
    if (closing !== null) return refuse(WINDOW_GONE)
    try {
      if (!(await input.signIns.save(input.account.id, signIn))) return refuse(NOT_SAVED)
      await input.onConnected(note)
    } catch (err) {
      // Only the kind of error: its message could hold a login name.
      console.error('Could not record a sign-in', { accountId: input.account.id, error: kindOf(err) })
      return refuse(NOT_SAVED)
    }
    await close()
    await input.afterClosed?.()
    return { connected: true, canKeep: false, note }
  }

  async function check(keep: boolean): Promise<DoneAnswer> {
    // A page used since then may hold another sign-in by now, which is checked first.
    if (keep && untold?.uses === uses) return keepSignIn(untold.signIn, KEPT_BY_HAND)
    const usesBefore = uses
    const signIn = await pool.signInOf(input.account.id)
    if (signIn === null) return refuse(NOT_SAVED)
    if (signIn.cookies.length === 0 && signIn.origins.length === 0) return refuse(NOBODY_YET)
    const seen = await input.confirm(signIn)
    if (seen.state === 'signed_out' || seen.signIn === null) return refuse(STILL_ASKS)
    if (seen.state === 'connected') return keepSignIn(seen.signIn, null)
    untold = { signIn: seen.signIn, uses: usesBefore }
    return keep ? keepSignIn(seen.signIn, KEPT_BY_HAND) : refuse(seen.note ?? '', true)
  }

  const window: SignInWindow = {
    id,
    projectId: input.projectId,
    accountId: input.account.id,
    page: () => session.page,
    picture() {
      lastAsked = Date.now()
      return session.livePicture()
    },
    input(next) {
      lastAsked = Date.now()
      uses += 1
      resetIdle()
      const turn = queue.then(() => replayLiveInput(session.page, next))
      queue = turn.catch(() => undefined)
      return turn
    },
    done({ keep = false } = {}) {
      if (checking !== null) return checking
      clearTimeout(idleTimer)
      checking = check(keep).finally(() => {
        checking = null
        lastAsked = Date.now()
        resetIdle()
      })
      return checking
    },
    cancel: close,
    isLeft: () => closing !== null || (checking === null && Date.now() - lastAsked >= SIGN_IN_WINDOW_LEFT_MS),
  }
  windows = new Map(windows).set(id, window)
  projects = new Map(projects).set(input.projectId, window)
  resetIdle()
  return window
}

/** Closes every window without keeping anything: for shutting down, and for tests. */
export async function closeAllSignInWindows(): Promise<void> {
  await Promise.all([...windows.values()].map((w) => w.cancel()))
}
