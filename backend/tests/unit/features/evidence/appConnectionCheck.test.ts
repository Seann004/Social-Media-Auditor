import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { confirmSignedIn, createVisitorPage, ensureSignedIn, type ConfirmInput } from '../../../../src/features/evidence/appConnectionCheck.js'
import type { SavedSignIn } from '../../../../src/features/evidence/appSignIn.js'
import type { AppView } from '../../../../src/features/evidence/appTypes.js'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { button, link, passwordField, view } from '../../../fixtures/appViews.js'
import { startAppWorld, TEEN_PASSWORD, type AppWorld } from '../../../fixtures/appWorld.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'

/** The check that a kept sign-in still works: the app's start page as the account sees it, beside the one visitors get. */
vi.setConfig({ testTimeout: TEST_TIMEOUT_MS })

/** Later than the practice app's landing page changes. */
const LOOK_AGAIN_MS = 3_000
const SIGNED_OUT = { state: 'signed_out', note: 'The app asks this account to log in.', signIn: null }

let world: AppWorld

beforeEach(async () => {
  world = await startAppWorld()
})

afterEach(async () => {
  vi.restoreAllMocks()
  await world.close()
})

afterAll(async () => {
  await closeBrowser()
})

const signInWith = (sid: string): SavedSignIn => ({
  cookies: [{ name: 'sid', value: sid, domain: '127.0.0.1', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' }],
  origins: [],
})
const sidOf = (signIn: SavedSignIn | null): string => signIn?.cookies.find((c) => c.name === 'sid')?.value ?? ''

/** Signs the teen account in to the practice app, as a person did once in a sign-in window. */
async function goodSignIn(): Promise<SavedSignIn> {
  const res = await fetch(`${world.social.url}/login`, {
    method: 'POST',
    body: new URLSearchParams({ username: world.teen.loginName, password: TEEN_PASSWORD }),
    redirect: 'manual',
  })
  const sid = /sid=([0-9a-f]+)/.exec(res.headers.get('set-cookie') ?? '')?.[1]
  if (sid === undefined) throw new Error('The practice app did not sign the account in.')
  return signInWith(sid)
}

async function expiredSignIn(): Promise<SavedSignIn> {
  const signIn = await goodSignIn()
  world.social.setMode({ expireSessions: true })
  return signIn
}

/** Whether the practice app still takes this session. */
async function works(sid: string): Promise<boolean> {
  const res = await fetch(`${world.social.url}/home`, { headers: { cookie: `sid=${sid}` }, redirect: 'manual' })
  return res.status === 200
}

const check = (signIn: SavedSignIn, path: string, extra: Partial<ConfirmInput> = {}): ReturnType<typeof confirmSignedIn> =>
  confirmSignedIn({
    browser: world.browser,
    baseGuard: world.baseGuard,
    app: { ...world.app, appUrl: `${world.social.url}${path}` },
    account: world.teen,
    secretKey: world.secretKey,
    signIn,
    secondLookMs: 0,
    ...extra,
  })

describe('confirmSignedIn', () => {
  it('is connected with a good sign-in, and hands back the one the app renewed', async () => {
    world.social.setMode({ renewSessions: true })
    const signIn = await goodSignIn()
    const result = await check(signIn, '/start')
    expect(result).toMatchObject({ state: 'connected', note: null })
    expect(sidOf(result.signIn)).toMatch(/^[0-9a-f]+$/)
    expect(sidOf(result.signIn)).not.toBe(sidOf(signIn))
    expect(await works(sidOf(result.signIn))).toBe(true)
    expect(await works(sidOf(signIn))).toBe(false)
  })

  it('is signed out with an expired sign-in', async () => {
    expect(await check(await expiredSignIn(), '/start')).toEqual(SIGNED_OUT)
  })

  it('is signed out without a sign-in, also when the start page has only a "Log in" link', async () => {
    const nothing: SavedSignIn = { cookies: [], origins: [] }
    expect(await check(nothing, '/start')).toEqual(SIGNED_OUT)
    expect(await check(nothing, '/landing')).toEqual(SIGNED_OUT)
  })

  it("can't tell when the page never answers, and keeps the sign-in", async () => {
    const signIn = await goodSignIn()
    const started = Date.now()
    const result = await check(signIn, '/hang', { timeoutMs: 2_000 })
    expect(result).toEqual({ state: 'unsure', note: "The app's page didn't load on this server.", signIn })
    expect(Date.now() - started).toBeLessThan(15_000)
    expect(world.browser.contexts()).toEqual([])
  })

  it("can't tell when the app's address can't be opened, and logs nothing of the sign-in", async () => {
    const signIn = await goodSignIn()
    const result = await check(signIn, '/start', { app: { ...world.app, appUrl: 'http://10.0.0.1/start' } })
    expect(result).toEqual({ state: 'unsure', note: "The app's page didn't load on this server.", signIn })
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(sidOf(signIn))
  })

  it("can't tell when the sign-in can't be put into the browser, which is not the same as signed out", async () => {
    const signIn = await goodSignIn()
    const refused: SavedSignIn = { ...signIn, cookies: signIn.cookies.map((cookie) => ({ ...cookie, name: '__Host-sid', path: '/deep' })) }
    expect(await check(refused, '/start')).toEqual({ state: 'unsure', note: "The app's page didn't load on this server.", signIn: refused })
  })

  it("can't tell when the app answers the account with an error", async () => {
    const result = await check(await goodSignIn(), '/nowhere')
    expect(result).toMatchObject({ state: 'unsure', note: "The app answered with an error (404), so SafetyAudit can't tell." })
  })

  it("can't tell when the app answers visitors with an error", async () => {
    const result = await check(await goodSignIn(), '/members')
    expect(result).toMatchObject({ state: 'unsure', note: "The app answered with an error (429), so SafetyAudit can't tell." })
  })

  it('looks a second time: a "Log in" that goes away is no log-in', async () => {
    // Later than it takes to open the page as a visitor, so only waiting gets past it.
    world.social.setMode({ landingDraws: 'log_in_first', landingChangesMs: 5_000 })
    expect(await check(await goodSignIn(), '/landing', { secondLookMs: 5_000 })).toMatchObject({ state: 'connected', note: null })
  })

  it('looks a second time: a sign-in form that goes away is no log-in either', async () => {
    world.social.setMode({ landingDraws: 'form_first' })
    expect(await check(await goodSignIn(), '/landing', { secondLookMs: LOOK_AGAIN_MS })).toMatchObject({ state: 'connected', note: null })
  })

  it('looks a second time: a "Log in" that is drawn late counts, for the account and for visitors', async () => {
    world.social.setMode({ landingDraws: 'log_in_late' })
    const signIn = await goodSignIn()
    expect(await check(signIn, '/landing', { secondLookMs: LOOK_AGAIN_MS })).toMatchObject({ state: 'connected', note: null })
    world.social.setMode({ expireSessions: true })
    expect(await check(signIn, '/landing', { secondLookMs: LOOK_AGAIN_MS })).toEqual(SIGNED_OUT)
  })

  it("doesn't open the page as a visitor when the account's page shows the form", async () => {
    const signIn = await expiredSignIn()
    const opened = vi.spyOn(world.browser, 'newContext')
    await check(signIn, '/start')
    expect(opened).toHaveBeenCalledTimes(1)
  })

  it("never has the account's page and the visitor's page open at once: together they were too much for a small server", async () => {
    const signIn = await goodSignIn()
    const newContext = world.browser.newContext.bind(world.browser)
    const openBefore: number[] = []
    vi.spyOn(world.browser, 'newContext').mockImplementation((opts) => {
      openBefore.push(world.browser.contexts().length)
      return newContext(opts)
    })
    expect(await check(signIn, '/start')).toMatchObject({ state: 'connected' })
    expect(openBefore).toEqual([0, 0])
  })

  it('closes both sessions afterwards', async () => {
    const signIn = await goodSignIn()
    const opened = vi.spyOn(world.browser, 'newContext')
    await check(signIn, '/start')
    expect(opened).toHaveBeenCalledTimes(2)
    expect(world.browser.contexts()).toEqual([])
  })
})

describe("the start page as visitors get it, for accounts that must be signed in", () => {
  const visitorPage = (path: string, app = { ...world.app, appUrl: `${world.social.url}${path}` }) =>
    createVisitorPage({ browser: world.browser, baseGuard: world.baseGuard, app, account: world.teen, secretKey: world.secretKey, signal: world.abort.signal, aborted: world.aborted, secondLookMs: 0 })

  it('is opened when it is first asked for, once, without any sign-in, and closed at once', async () => {
    const opened = vi.spyOn(world.browser, 'newContext')
    const visitor = visitorPage('/landing')
    expect(opened).not.toHaveBeenCalled()
    const [first, second] = [await visitor(), await visitor()]
    expect(first?.elements.map((el) => el.name)).toContain('Log in')
    expect(second).toBe(first)
    expect(opened).toHaveBeenCalledTimes(1)
    expect(world.browser.contexts()).toEqual([])
  })

  it('waits for a "Log in" that is drawn late', async () => {
    world.social.setMode({ landingDraws: 'log_in_late' })
    const late = createVisitorPage({ browser: world.browser, baseGuard: world.baseGuard, app: { ...world.app, appUrl: `${world.social.url}/landing` }, account: world.teen, secretKey: world.secretKey, signal: world.abort.signal, aborted: world.aborted, secondLookMs: LOOK_AGAIN_MS })
    expect((await late())?.elements.map((el) => el.name)).toContain('Log in')
  })

  it.each([
    ['is a bot check', () => visitorPage('/verify-forever')],
    ['is answered with an error', () => visitorPage('/members')],
    ["can't be opened", () => visitorPage('/', { ...world.app, appUrl: 'http://10.0.0.1/start' })],
  ])('says nothing when it %s', async (_what, visitor) => {
    expect(await visitor()()).toBeNull()
    expect(world.browser.contexts()).toEqual([])
  })
})

describe('ensureSignedIn', () => {
  const HOME = view([link('For you'), link('Messages'), link('Settings')])
  const VISITOR = view([link('Explore'), button('Sign up'), link('Log in')])
  const OPTIONS = view([button('Continue with OtherService'), link('Use phone / email / username'), link('Log in')])
  const FORM = view([passwordField, button('Log in')], { url: 'https://www.app.test/login' })
  const CONNECTED = { state: 'connected', note: null }
  const OUT = { state: 'signed_out', note: 'The app asks this account to log in.' }

  /** Runs it on made-up pages: `reads` are what the next looks give, `presses` what each press leads to. */
  async function ensure(opts: { first: AppView; reads?: (AppView | null)[]; presses?: AppView[]; letsIn?: boolean; visitor?: AppView | null; stopped?: boolean }) {
    let did: string[] = []
    const reads = [...(opts.reads ?? [])]
    const presses = [...(opts.presses ?? [])]
    const abort = new AbortController()
    if (opts.stopped) abort.abort()
    const check = await ensureSignedIn({
      view: opts.first,
      read: async () => {
        did = [...did, 'read']
        return reads.shift() ?? null
      },
      onSignedOut: () => {
        did = [...did, 'signed out']
      },
      press: async (el) => {
        did = [...did, `press ${el.name}`]
        return presses.shift() ?? null
      },
      signIn: async () => {
        did = [...did, 'sign in']
        return opts.letsIn ?? false
      },
      visitor: async () => (opts.visitor === undefined ? VISITOR : opts.visitor),
      secondLookMs: 0,
      signal: abort.signal,
    })
    return { check, did }
  }

  it('does nothing for an account whose page offers no log-in', async () => {
    expect(await ensure({ first: HOME })).toEqual({ check: CONNECTED, did: [] })
  })

  it('looks again before it believes a page that asks to log in', async () => {
    expect(await ensure({ first: VISITOR, reads: [HOME] })).toEqual({ check: CONNECTED, did: ['read'] })
  })

  it('goes to the form by the "Log in" of the page, then signs in, and says first that the account is signed out', async () => {
    expect(await ensure({ first: VISITOR, reads: [VISITOR], presses: [FORM], letsIn: true })).toEqual({ check: CONNECTED, did: ['read', 'signed out', 'press Log in', 'sign in'] })
  })

  it('signs in at once where the form already shows', async () => {
    expect(await ensure({ first: FORM, reads: [FORM], letsIn: true })).toEqual({ check: CONNECTED, did: ['read', 'signed out', 'sign in'] })
  })

  it("goes by the app's list of ways to log in", async () => {
    expect(await ensure({ first: VISITOR, reads: [VISITOR], presses: [OPTIONS, FORM], letsIn: true })).toEqual({
      check: CONNECTED,
      did: ['read', 'signed out', 'press Log in', 'press Use phone / email / username', 'sign in'],
    })
  })

  it('gives up after three steps that lead to no form', async () => {
    const ways = ['Use email', 'Use username', 'Use another email'].map((name) => view([link(name), link('Explore'), link('About')]))
    const { check, did } = await ensure({ first: VISITOR, reads: [VISITOR, ways[2]], presses: ways })
    expect(check).toEqual(OUT)
    expect(did.filter((step) => step.startsWith('press'))).toHaveLength(3)
  })

  it('believes a page that shows the account signed in on the way to the form', async () => {
    expect(await ensure({ first: VISITOR, reads: [VISITOR, HOME], presses: [HOME] })).toEqual({ check: CONNECTED, did: ['read', 'signed out', 'press Log in', 'sign in', 'read'] })
  })

  it('stays signed out when the last page can not tell, or can not be read', async () => {
    const code = view([button('Verify')], { text: 'Enter the 6-digit verification code' })
    expect((await ensure({ first: FORM, reads: [FORM, code] })).check).toEqual(OUT)
    expect((await ensure({ first: FORM, reads: [FORM, null] })).check).toEqual(OUT)
  })

  it("types nothing when it can't tell", async () => {
    const empty = view([], { text: '' })
    expect(await ensure({ first: empty, reads: [empty] })).toEqual({ check: { state: 'unsure', note: "The app's page was empty." }, did: ['read'] })
  })

  it('goes by the first page when the second look gives none', async () => {
    expect(await ensure({ first: FORM, reads: [null], letsIn: true })).toEqual({ check: CONNECTED, did: ['read', 'signed out', 'sign in'] })
  })

  it('does nothing more once the run is stopped', async () => {
    const { did } = await ensure({ first: VISITOR, reads: [VISITOR], stopped: true })
    expect(did.filter((step) => step !== 'read')).toEqual([])
  })
})
