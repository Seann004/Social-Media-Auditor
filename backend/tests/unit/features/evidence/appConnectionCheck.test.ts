import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { confirmSignedIn, type ConfirmInput } from '../../../../src/features/evidence/appConnectionCheck.js'
import type { SavedSignIn } from '../../../../src/features/evidence/appSignIn.js'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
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

  it('closes both sessions afterwards', async () => {
    const signIn = await goodSignIn()
    const opened = vi.spyOn(world.browser, 'newContext')
    await check(signIn, '/start')
    expect(opened).toHaveBeenCalledTimes(2)
    expect(world.browser.contexts()).toEqual([])
  })
})
