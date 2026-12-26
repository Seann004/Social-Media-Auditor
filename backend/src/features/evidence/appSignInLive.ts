/**
 * Sign-in windows: an auditor signs a test account in once, by hand, in SafetyAudit's own server browser, shown
 * in the website as a live picture. Done keeps that account's sign-in (sealed, as runs keep it), so later runs
 * start signed in; Cancel, or no input for a while, closes the browser and keeps nothing. SafetyAudit never types,
 * clicks or solves anything here itself: only the auditor's own inputs reach the page. One window per project,
 * kept in this process's memory, like the live-run register.
 */
import { randomUUID } from 'node:crypto'
import type { Browser, Page } from 'playwright'
import { liveClick, liveDrag, liveKeys, type DragPoint, type LiveKey } from './appLiveInput.js'
import { createSessionPool, type AppSession, type AppSessionPool } from './appSession.js'
import type { SavedSignInStore } from './appSignIn.js'
import type { AppSource, TestAccount } from './appTypes.js'
import type { LivePicture } from './liveRun.js'
import type { UrlGuard } from './urlGuard.js'

/** A window with no input for this long closes by itself, keeping nothing. */
export const SIGN_IN_WINDOW_IDLE_MS = 10 * 60_000

export type SignInInput = { kind: 'click'; x: number; y: number } | { kind: 'keys'; text?: string; key?: LiveKey } | { kind: 'drag'; path: DragPoint[] }

export interface SignInWindowInput {
  projectId: string
  account: TestAccount
  app: AppSource
  browser: Browser
  baseGuard: UrlGuard
  secretKey: Buffer
  signIns: SavedSignInStore
  idleMs?: number
}

export interface SignInWindow {
  id: string
  projectId: string
  accountId: string
  page(): Page
  picture(): Promise<LivePicture | null>
  /** One input of the auditor's, after any still under way. Typed text is never logged. */
  input(input: SignInInput): Promise<void>
  /** Keeps the account's sign-in and closes the browser. */
  done(): Promise<void>
  /** Closes the browser and keeps nothing. */
  cancel(): Promise<void>
}

export class SignInWindowBusyError extends Error {
  constructor() {
    super('A sign-in window is already open on this project.')
    this.name = 'SignInWindowBusyError'
  }
}

/** Open windows by id, and the project each one holds; replaced, never changed in place. */
let windows: ReadonlyMap<string, SignInWindow> = new Map()
let projects: ReadonlySet<string> = new Set()

const without = <K, V>(map: ReadonlyMap<K, V>, key: K): ReadonlyMap<K, V> => new Map([...map].filter(([k]) => k !== key))

export function signInWindowOf(id: string): SignInWindow | null {
  return windows.get(id) ?? null
}

export function signInWindowOfProject(projectId: string): SignInWindow | null {
  return [...windows.values()].find((w) => w.projectId === projectId) ?? null
}

/** Whether the project has a window open, or one still opening. */
export function hasSignInWindow(projectId: string): boolean {
  return projects.has(projectId)
}

/** Opens a window on the app for this account. Throws SignInWindowBusyError when the project has one already. */
export async function openSignInWindow(input: SignInWindowInput): Promise<SignInWindow> {
  if (projects.has(input.projectId)) throw new SignInWindowBusyError()
  // Held before the first wait, so two opens at once cannot both pass the check.
  projects = new Set(projects).add(input.projectId)
  const abort = new AbortController()
  let keep = false
  // Loads as runs do; saves only once Done was pressed.
  const signIns: SavedSignInStore = {
    load: (accountId) => input.signIns.load(accountId),
    save: (accountId, cookies) => (keep ? input.signIns.save(accountId, cookies) : Promise.resolve()),
  }
  const pool: AppSessionPool = createSessionPool({
    browser: input.browser,
    baseGuard: input.baseGuard,
    app: input.app,
    accounts: [input.account],
    secretKey: input.secretKey,
    signal: abort.signal,
    aborted: new Promise((resolve) => abort.signal.addEventListener('abort', () => resolve(null), { once: true })),
    signIns,
  })
  let session: AppSession
  try {
    session = await pool.open(input.account.id)
  } catch (err) {
    projects = new Set([...projects].filter((p) => p !== input.projectId))
    await pool.closeAll().catch(() => undefined)
    abort.abort()
    throw err
  }

  const id = randomUUID()
  const idleMs = input.idleMs ?? SIGN_IN_WINDOW_IDLE_MS
  let idleTimer: ReturnType<typeof setTimeout> | undefined
  let queue: Promise<void> = Promise.resolve()
  let closing: Promise<void> | null = null

  const close = (save: boolean): Promise<void> => {
    if (closing !== null) return closing
    clearTimeout(idleTimer)
    keep = save
    windows = without(windows, id)
    closing = (async () => {
      try {
        await queue.catch(() => undefined)
        await pool.closeAll()
      } catch (err) {
        console.error('Could not close a sign-in window', { projectId: input.projectId, error: err instanceof Error ? err.name : 'unknown' })
      } finally {
        abort.abort()
        projects = new Set([...projects].filter((p) => p !== input.projectId))
      }
    })()
    return closing
  }
  const resetIdle = (): void => {
    clearTimeout(idleTimer)
    idleTimer = setTimeout(() => void close(false), idleMs)
  }

  const window: SignInWindow = {
    id,
    projectId: input.projectId,
    accountId: input.account.id,
    page: () => session.page,
    picture: () => session.livePicture(),
    input(next) {
      resetIdle()
      const page = session.page
      const turn = queue.then(async () => {
        if (next.kind === 'click') await liveClick(page, next.x, next.y)
        else if (next.kind === 'drag') await liveDrag(page, next.path)
        else await liveKeys(page, { text: next.text, key: next.key })
      })
      queue = turn.catch(() => undefined)
      return turn
    },
    done: () => close(true),
    cancel: () => close(false),
  }
  windows = new Map(windows).set(id, window)
  resetIdle()
  return window
}

/** Closes every window without keeping anything: for shutting down, and for tests. */
export async function closeAllSignInWindows(): Promise<void> {
  await Promise.all([...windows.values()].map((w) => w.cancel()))
}
