import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SignInCheck } from '../../../../src/features/evidence/appConnection.js'
import { confirmSignedIn } from '../../../../src/features/evidence/appConnectionCheck.js'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { createMemoryAppRepository } from '../../../../src/features/evidence/memoryAppRepository.js'
import { createSessionPool } from '../../../../src/features/evidence/appSession.js'
import { createSignInStore, type SavedSignIn } from '../../../../src/features/evidence/appSignIn.js'
import {
  closeAllSignInWindows,
  isWindowInUse,
  openSignInWindow,
  SIGN_IN_WINDOW_LEFT_MS,
  SignInWindowBusyError,
  signInWindowOf,
  signInWindowOfProject,
  type SignInWindow,
  type SignInWindowInput,
} from '../../../../src/features/evidence/appSignInLive.js'
import { startAppWorld, TEEN_PASSWORD, type AppWorld } from '../../../fixtures/appWorld.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
import type { AppRepository } from '../../../../src/features/evidence/appRepository.js'

vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 2 })

const PROJECT = 'p-sign-in'
const CONNECTED: SignInCheck = { state: 'connected', note: null }
const SIGNED_OUT: SignInCheck = { state: 'signed_out', note: 'The app asks this account to log in.' }
const CANT_TELL: SignInCheck = { state: 'unsure', note: "This app shows visitors no log-in, so SafetyAudit can't tell." }
const signInWith = (value: string): SavedSignIn => ({
  cookies: [{ name: 'sid', value, domain: '127.0.0.1', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' }],
  origins: [],
})
/** The sign-in as the app renewed it while it was checked. */
const RENEWED = signInWith('renewed')
let world: AppWorld
let appRepo: AppRepository

beforeEach(async () => {
  world = await startAppWorld()
  appRepo = createMemoryAppRepository()
  await appRepo.addTestAccount({ ...world.teen, projectId: PROJECT })
})
afterEach(async () => {
  vi.restoreAllMocks()
  await closeAllSignInWindows()
  await world.close()
})
afterAll(async () => {
  await closeBrowser()
})

const storeOf = () => createSignInStore({ repo: appRepo, key: world.secretKey, projectId: PROJECT, app: world.app })

/** A check in a fresh session that gives this answer, and the sign-in as the app renewed it. */
const says = (seen: SignInCheck) => vi.fn<SignInWindowInput['confirm']>(async () => ({ ...seen, signIn: seen.state === 'signed_out' ? null : RENEWED }))
/** The real one. /start shows visitors the sign-in form, and an account its home page. */
const realCheck: SignInWindowInput['confirm'] = (signIn) =>
  confirmSignedIn({
    browser: world.browser,
    baseGuard: world.baseGuard,
    app: { ...world.app, appUrl: `${world.social.url}/start` },
    account: world.teen,
    secretKey: world.secretKey,
    signIn,
    secondLookMs: 0,
  })

const open = (over: Partial<SignInWindowInput> = {}): Promise<SignInWindow> =>
  openSignInWindow({
    projectId: PROJECT,
    account: world.teen,
    app: world.app,
    browser: world.browser,
    baseGuard: world.baseGuard,
    secretKey: world.secretKey,
    signIns: storeOf(),
    confirm: says(CONNECTED),
    onConnected: async () => undefined,
    ...over,
  })

/** A window whose session holds a cookie of the app, as after signing in, without typing anything. */
async function openWithSession(over: Partial<SignInWindowInput> = {}): Promise<SignInWindow> {
  const window = await open(over)
  await window.page().context().addCookies([{ name: 'sid', value: 'from-the-window', url: world.social.url }])
  return window
}

const isOpen = (window: SignInWindow): boolean => signInWindowOf(window.id) !== null
/** Moves the clock on by this much from now on. */
function passes(ms: number): void {
  const clock = Date.now
  vi.spyOn(Date, 'now').mockImplementation(() => clock() + ms)
}
const stored = (): Promise<SavedSignIn | null> => storeOf().load(world.teen.id)

/** The auditor's part: clicks into each box and types, then presses Sign in, all as live inputs. */
async function signInByHand(window: SignInWindow): Promise<void> {
  const page = window.page()
  const centre = async (selector: string) => {
    const box = (await page.locator(selector).first().boundingBox())!
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
  await window.input({ kind: 'click', ...(await centre('input[name="username"], input[type="text"]')) })
  await window.input({ kind: 'keys', text: world.teen.loginName })
  await window.input({ kind: 'click', ...(await centre('input[type="password"]')) })
  await window.input({ kind: 'keys', text: TEEN_PASSWORD })
  await window.input({ kind: 'keys', key: 'Enter' })
  await page.waitForURL((url) => url.pathname !== '/login', { timeout: TEST_TIMEOUT_MS })
}

/**
 * Whether a fresh run session for the teen is already signed in. The app's address is its /login page, which shows the
 * form either way; /home links to Messages only for a signed-in account.
 */
async function freshSessionSignedIn(): Promise<boolean> {
  const abort = new AbortController()
  const pool = createSessionPool({
    browser: world.browser,
    baseGuard: world.baseGuard,
    app: world.app,
    accounts: [world.teen, world.adult],
    secretKey: world.secretKey,
    signal: abort.signal,
    aborted: new Promise(() => undefined),
    signIns: storeOf(),
  })
  try {
    const session = await pool.open(world.teen.id)
    await session.gotoInApp(`${world.social.url}/home`)
    const view = await session.read()
    return view.elements.some((e) => e.role === 'link' && e.name === 'Messages')
  } finally {
    await pool.closeAll()
  }
}

describe('the sign-in window', () => {
  it("opens on the app and gives a picture of its page", async () => {
    const window = await open()
    const picture = await window.picture()
    expect(picture?.jpeg.length).toBeGreaterThan(0)
    expect(await window.page().locator('input[type="password"]').count()).toBeGreaterThan(0)
    expect(signInWindowOfProject(PROJECT)?.id).toBe(window.id)
  })

  it("opens signed out when a connected account's sign-in can't be put back, as the person signs in anyway", async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const unreadable = { ...storeOf(), load: () => Promise.reject(new Error('The saved sign-in could not be read.')) }
    expect(isOpen(await open({ account: { ...world.teen, connection: 'connected' }, signIns: unreadable }))).toBe(true)
    expect(said).toHaveBeenCalledOnce()
  })

  it('clicks and typed keys reach the page, and Done saves the sign-in for the next run', async () => {
    const window = await open({ confirm: realCheck })
    await signInByHand(window)
    expect(await window.done()).toEqual({ connected: true, canKeep: false, note: null })
    expect(isOpen(window)).toBe(false)
    expect(await appRepo.getSavedSignIn(world.teen.id)).not.toBeNull()
    expect(await freshSessionSignedIn()).toBe(true)
  })

  it('Cancel closes the window and saves nothing', async () => {
    const window = await open()
    await signInByHand(window)
    await window.cancel()
    expect(signInWindowOf(window.id)).toBeNull()
    expect(await appRepo.getSavedSignIn(world.teen.id)).toBeNull()
    expect(await freshSessionSignedIn()).toBe(false)
  })

  it('a window left idle closes by itself and saves nothing', async () => {
    const window = await open({ idleMs: 5_000 })
    await signInByHand(window)
    await vi.waitFor(() => expect(isOpen(window)).toBe(false), { timeout: 20_000, interval: 200 })
    expect(signInWindowOfProject(PROJECT)).toBeNull()
    expect(await appRepo.getSavedSignIn(world.teen.id)).toBeNull()
  })

  it('a second window on the same project is refused while one is open', async () => {
    await open()
    await expect(open()).rejects.toBeInstanceOf(SignInWindowBusyError)
  })
})

describe('a window whose page nobody looks at any more', () => {
  it('is closed once another is wanted, and keeps nothing', async () => {
    const left = await openWithSession()
    passes(SIGN_IN_WINDOW_LEFT_MS)
    expect(await isWindowInUse('p-another')).toBe(false)
    expect(isOpen(left)).toBe(true)
    expect(await isWindowInUse(PROJECT)).toBe(false)
    expect(isOpen(left)).toBe(false)
    expect(await stored()).toBeNull()
    expect(isOpen(await open())).toBe(true)
  })

  it('is one whose picture is no longer asked for and whose page is no longer used', async () => {
    const window = await open()
    const almost = SIGN_IN_WINDOW_LEFT_MS - 5_000
    passes(almost)
    await window.picture()
    passes(almost)
    expect(await isWindowInUse(PROJECT)).toBe(true)
    await window.input({ kind: 'keys', key: 'Tab' })
    passes(almost)
    expect(await isWindowInUse(PROJECT)).toBe(true)
    expect(isOpen(window)).toBe(true)
  })

  it('is not one that Done still checks, however long that takes, nor right after it', async () => {
    let answer: (seen: Awaited<ReturnType<SignInWindowInput['confirm']>>) => void = () => undefined
    const confirm = vi.fn<SignInWindowInput['confirm']>(() => new Promise((resolve) => (answer = resolve)))
    const window = await openWithSession({ confirm })
    const done = window.done()
    await vi.waitFor(() => expect(confirm).toHaveBeenCalled(), { timeout: 10_000 })
    passes(SIGN_IN_WINDOW_LEFT_MS * 3)
    expect(await isWindowInUse(PROJECT)).toBe(true)
    answer({ ...CANT_TELL, signIn: RENEWED })
    await done
    expect(await isWindowInUse(PROJECT)).toBe(true)
    expect(isOpen(window)).toBe(true)
  })

  it('is not one that is still opening', async () => {
    const opening = open()
    passes(SIGN_IN_WINDOW_LEFT_MS)
    expect(await isWindowInUse(PROJECT)).toBe(true)
    expect(isOpen(await opening)).toBe(true)
  })
})

describe('a window whose page hangs as it opens', () => {
  it('gives up after its limit, closes the page, and leaves the project free', async () => {
    const started = Date.now()
    await expect(open({ app: { ...world.app, appUrl: `${world.social.url}/busy` }, openMs: 3_000 })).rejects.toThrow(/timed out/)
    expect(Date.now() - started).toBeLessThan(25_000)
    expect(await isWindowInUse(PROJECT)).toBe(false)
    expect(world.browser.contexts()).toEqual([])
  })
})

describe('a window that is closing', () => {
  it('is waited for, so that the next one can open at once', async () => {
    const window = await open()
    const closed = window.cancel()
    expect(await isWindowInUse(PROJECT)).toBe(false)
    expect(isOpen(await open())).toBe(true)
    await closed
  })

  it('closes although an input never ends', async () => {
    const window = await open()
    vi.spyOn(window.page().keyboard, 'press').mockReturnValue(new Promise(() => undefined))
    void window.input({ kind: 'keys', key: 'Enter' })
    await window.cancel()
    expect(await isWindowInUse(PROJECT)).toBe(false)
  })
})

describe('Done', () => {
  it('before anyone has signed in: says so, keeps nothing and leaves the window open', async () => {
    const confirm = says(CONNECTED)
    const window = await open({ confirm })
    expect(await window.done()).toEqual({ connected: false, canKeep: false, note: 'Nobody is signed in yet. Sign in on the picture, then press Done.' })
    expect(confirm).not.toHaveBeenCalled()
    expect(isOpen(window)).toBe(true)
    expect(await stored()).toBeNull()
  })

  it('on the page that asks for a code: the app still wants a log-in, so the window stays open and nothing is kept', async () => {
    world.social.setMode({ twoFactorOnLogin: true })
    const window = await open({ confirm: realCheck })
    await signInByHand(window)
    expect(await window.done()).toEqual({ connected: false, canKeep: false, note: 'The app still asks for a log-in. Finish signing in, then press Done.' })
    expect(isOpen(window)).toBe(true)
    expect(await stored()).toBeNull()
  })

  it('when signed in: checks the sign-in of the window, keeps it as the app renewed it, and closes', async () => {
    const confirm = says(CONNECTED)
    const onConnected = vi.fn(async () => undefined)
    const window = await openWithSession({ confirm, onConnected })
    expect(await window.done()).toEqual({ connected: true, canKeep: false, note: null })
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(confirm.mock.calls[0][0].cookies).toMatchObject([{ name: 'sid', value: 'from-the-window' }])
    expect(await stored()).toEqual(RENEWED)
    expect(onConnected.mock.calls).toEqual([[null]])
    expect(isOpen(window)).toBe(false)
  })

  it('when the sign-in can\'t be saved: says so and leaves the window open for another try', async () => {
    const onConnected = vi.fn(async () => undefined)
    const save = vi.fn(async () => false)
    const window = await openWithSession({ onConnected, signIns: { load: async () => null, save } })
    const answer = { connected: false, canKeep: false, note: "The sign-in couldn't be saved. Press Done again." }
    expect(await window.done()).toEqual(answer)
    expect(onConnected).not.toHaveBeenCalled()
    save.mockResolvedValue(true)
    onConnected.mockRejectedValueOnce(new Error('database down'))
    expect(await window.done()).toEqual(answer)
    expect(isOpen(window)).toBe(true)
    expect(await window.done()).toEqual({ connected: true, canKeep: false, note: null })
  })

  it('when SafetyAudit can\'t tell: gives the reason, and Keep it anyway keeps what was checked, without checking again', async () => {
    const confirm = says(CANT_TELL)
    const onConnected = vi.fn(async () => undefined)
    const window = await openWithSession({ confirm, onConnected })
    expect(await window.done()).toEqual({ connected: false, canKeep: true, note: CANT_TELL.note })
    expect(isOpen(window)).toBe(true)
    expect(await stored()).toBeNull()
    const kept = "Confirmed by a person. SafetyAudit couldn't check it itself."
    expect(await window.done({ keep: true })).toEqual({ connected: true, canKeep: false, note: kept })
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(await stored()).toEqual(RENEWED)
    expect(onConnected.mock.calls).toEqual([[kept]])
    expect(isOpen(window)).toBe(false)
  })

  it('Keep it anyway checks again once something was clicked or typed since, and never keeps an account that is signed out', async () => {
    const confirm = says(CANT_TELL)
    const window = await openWithSession({ confirm })
    await window.done()
    await window.input({ kind: 'click', x: 1, y: 1 })
    confirm.mockResolvedValueOnce({ ...SIGNED_OUT, signIn: null })
    expect(await window.done({ keep: true })).toMatchObject({ connected: false, canKeep: false })
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(await stored()).toBeNull()
    expect(isOpen(window)).toBe(true)
  })

  it('Keep it anyway checks again too when the page was used while it was being checked', async () => {
    let answer: (seen: Awaited<ReturnType<SignInWindowInput['confirm']>>) => void = () => undefined
    const confirm = says(CANT_TELL)
    confirm.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    const window = await openWithSession({ confirm })
    const done = window.done()
    await vi.waitFor(() => expect(confirm).toHaveBeenCalled(), { timeout: 10_000 })
    await window.input({ kind: 'click', x: 1, y: 1 })
    answer({ ...CANT_TELL, signIn: signInWith('before the click') })
    expect((await done).canKeep).toBe(true)
    expect((await window.done({ keep: true })).connected).toBe(true)
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(await stored()).toEqual(RENEWED)
  })

  it('pressed twice at once: one check, and the same answer for both', async () => {
    const confirm = says(CONNECTED)
    const window = await openWithSession({ confirm })
    const [first, second] = await Promise.all([window.done(), window.done()])
    expect(second).toEqual(first)
    expect(first.connected).toBe(true)
    expect(confirm).toHaveBeenCalledTimes(1)
  })

  it('when the check itself breaks: the next press checks again', async () => {
    const confirm = says(CONNECTED)
    confirm.mockRejectedValueOnce(new Error('no browser'))
    const window = await openWithSession({ confirm })
    await expect(window.done()).rejects.toThrow('no browser')
    expect(isOpen(window)).toBe(true)
    expect((await window.done()).connected).toBe(true)
  })

  it('takes longer than the idle limit: the window stays open while it checks, and the limit counts again afterwards', async () => {
    const confirm = vi.fn<SignInWindowInput['confirm']>(async (signIn) => {
      await new Promise((resolve) => setTimeout(resolve, 4_000))
      return { ...CANT_TELL, signIn }
    })
    const window = await openWithSession({ confirm, idleMs: 2_000 })
    expect(await window.done()).toMatchObject({ canKeep: true })
    expect(isOpen(window)).toBe(true)
    await vi.waitFor(() => expect(isOpen(window)).toBe(false), { timeout: 20_000, interval: 200 })
  })

  it('Cancel during the check wins: nothing is kept', async () => {
    let answer: (seen: Awaited<ReturnType<SignInWindowInput['confirm']>>) => void = () => undefined
    const confirm = vi.fn<SignInWindowInput['confirm']>(() => new Promise((resolve) => (answer = resolve)))
    const onConnected = vi.fn(async () => undefined)
    const window = await openWithSession({ confirm, onConnected })
    const done = window.done()
    await vi.waitFor(() => expect(confirm).toHaveBeenCalled(), { timeout: 10_000 })
    await window.cancel()
    answer({ ...CONNECTED, signIn: RENEWED })
    expect(await done).toEqual({ connected: false, canKeep: false, note: 'This sign-in window has closed. Open a new one.' })
    expect(await stored()).toBeNull()
    expect(onConnected).not.toHaveBeenCalled()
  })
})
