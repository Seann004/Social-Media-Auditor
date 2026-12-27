import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CheckDeps, CheckInput } from '../../../../src/features/evidence/appCheck.js'
import { createPasswordGate, type PasswordGate } from '../../../../src/features/evidence/appConnection.js'
import { createVisitorPage } from '../../../../src/features/evidence/appConnectionCheck.js'
import { sealSignIn, type SavedSignIn } from '../../../../src/features/evidence/appSignIn.js'
import { isFullSweep } from '../../../../src/features/evidence/appSteps.js'
import type { AppSource, TestAccount } from '../../../../src/features/evidence/appTypes.js'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { ADULT_PASSWORD, makeAccount, PROJECT_ID, startAppWorld, TEEN_PASSWORD, type AppWorld } from '../../../fixtures/appWorld.js'
import { createCheckKit, on, openPath, RUN, type CheckKit, type CheckRun } from '../../../fixtures/checkWorld.js'
import type { ScriptEntry } from '../../../fixtures/fakeAgent.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'

/**
 * An account whose screens are saved must be signed in. The practice app opens on a page where visitors get only a "Log in"
 * link, and the account's kept sign-in may have run out since.
 */
vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 4 })

const ASKS = 'The app asks this account to log in.'
const STILL_ASKS = 'The app still asks this account to log in after its login name and password were typed.'
const TYPED_TODAY = 'The app asks this account to log in again, and SafetyAudit types a password at most once a day.'
const CODE = 'The page asks for a 2-factor or login code.'
const FINISH: ScriptEntry = { type: 'finish', observations: 'Seen.', evidenceSteps: [] }
const PASSWORDS: Record<string, string> = { 'acc-teen': TEEN_PASSWORD, 'acc-adult': ADULT_PASSWORD }

let world: AppWorld
let kit: CheckKit
let app: AppSource
let gate: PasswordGate
let told: string[]

beforeEach(async () => {
  world = await startAppWorld()
  world.social.setMode({ settingsMenu: true })
  told = []
})

afterEach(async () => {
  await kit.pool.closeAll()
  await world.close()
  vi.restoreAllMocks()
})

afterAll(async () => {
  await closeBrowser()
})

/** Accounts that were connected before, and the gate every run has. */
async function useAccounts(accounts: TestAccount[], path = '/landing'): Promise<void> {
  app = { ...world.app, appUrl: `${world.social.url}${path}` }
  kit = createCheckKit(world, accounts, app, { keepSignIns: true })
  for (const account of accounts) await kit.appRepo.addTestAccount(account)
  for (const account of accounts) await kit.appRepo.updateTestAccount(account.id, { connection: 'connected' })
  gate = createPasswordGate({
    appRepo: kit.appRepo,
    onNeedsPerson: async (account, why) => {
      told = [...told, `${account.label}: ${why}`]
    },
  })
}

/** Signs the account in to the practice app and keeps the sign-in, as Connect does. */
async function connect({ id, loginName }: TestAccount): Promise<void> {
  const res = await fetch(`${world.social.url}/login`, { method: 'POST', body: new URLSearchParams({ username: loginName, password: PASSWORDS[id] }), redirect: 'manual' })
  const sid = /sid=([0-9a-f]+)/.exec(res.headers.get('set-cookie') ?? '')?.[1]
  if (sid === undefined) throw new Error('The practice app did not sign the account in.')
  const signIn: SavedSignIn = { cookies: [{ name: 'sid', value: sid, domain: '127.0.0.1', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' }], origins: [] }
  await kit.appRepo.setSavedSignIn(id, sealSignIn(signIn, world.secretKey, PROJECT_ID, id))
}

const signOutEverywhere = (): void => world.social.setMode({ expireSessions: true })
/** The account's password was typed an hour ago, so today it isn't typed again. */
const typedAnHourAgo = (id = 'acc-teen') => kit.appRepo.updateTestAccount(id, { passwordTriedAt: new Date(Date.now() - 3_600_000).toISOString() })

const signedInOnly = (secondLookMs = 0): Partial<CheckDeps> => ({
  autoSignIn: true,
  autoOpenSettings: true,
  passwordGate: gate,
  secondLookMs,
  visitorPage: createVisitorPage({ browser: world.browser, baseGuard: world.baseGuard, app, account: kit.accounts[0], secretKey: world.secretKey, signal: world.abort.signal, aborted: world.aborted, secondLookMs }),
})

/** The settings walk as a run that saves screens makes it. */
const walk = (over: Partial<CheckInput> = {}, deps: Partial<CheckDeps> = signedInOnly()): Promise<CheckRun> => kit.check([], { item: null, tour: true, mustBeSignedIn: true, ...over }, deps)

const typedPasswords = (): number => world.social.state().loginAttempts.length
const stored = async (id = 'acc-teen'): Promise<TestAccount> => (await kit.appRepo.getTestAccount(id)) as TestAccount
const pages = async () => kit.repo.listPages(RUN.id)
const savedPaths = async (): Promise<string[]> => (await pages()).map((p) => new URL(p.finalUrl ?? p.url).pathname)

describe('runCheck for accounts that must be signed in', () => {
  it('goes ahead with one that is, opening nothing else and typing nothing', async () => {
    await useAccounts([world.teen])
    await connect(world.teen)
    const before = typedPasswords()
    const sessions = vi.spyOn(world.browser, 'newContext')
    const { outcome } = await walk()
    expect(outcome.steps.filter(isFullSweep)).toHaveLength(1)
    expect(await savedPaths()).toContain('/landing')
    expect(typedPasswords()).toBe(before)
    expect(sessions).toHaveBeenCalledTimes(1)
  })

  it('signs one in whose sign-in ran out: opens the "Log in" link, types the password once, and goes on', async () => {
    await useAccounts([world.teen])
    await connect(world.teen)
    signOutEverywhere()
    const before = typedPasswords()
    const { outcome } = await walk()
    expect(outcome.steps.map((s) => s.line).slice(0, 5)).toEqual([
      'Step 1 · Teen 15 · switched to Teen 15 → page /landing opened',
      'Step 2 · Teen 15 · clicked link "Log in" → page /login opened',
      'Step 3 · Teen 15 · filled the login of Teen 15 into "Username" → page unchanged',
      'Step 4 · Teen 15 · filled the password of Teen 15 into "Password" → page unchanged',
      'Step 5 · Teen 15 · clicked button "Sign in" → page /home opened',
    ])
    expect(typedPasswords()).toBe(before + 1)
    expect(outcome.steps.filter(isFullSweep)).toHaveLength(1)
    expect(await savedPaths()).toEqual(expect.arrayContaining(['/home', '/settings/privacy']))
    expect(await savedPaths()).not.toContain('/landing')
    expect(await savedPaths()).not.toContain('/login')
    expect(await stored()).toMatchObject({ connection: 'connected', connectionNote: null })
    expect(told).toEqual([])
  })

  it('saves no page of one whose password the app refuses, and says once that it needs reconnecting', async () => {
    const wrong = makeAccount({ id: 'acc-teen', label: 'Teen 15', ageGroup: 'under_18', age: 15, loginName: 'teen.login@example.test', handles: ['teen15'] }, 'Not-The-Password', world.secretKey)
    await useAccounts([wrong])
    const { outcome } = await walk()
    expect(typedPasswords()).toBe(1)
    expect(await pages()).toEqual([])
    expect(outcome.steps.filter(isFullSweep)).toEqual([])
    expect(await stored()).toMatchObject({ connection: 'needs_reconnect', connectionNote: STILL_ASKS })
    expect(told).toEqual([`Teen 15: ${STILL_ASKS}`])
  })

  it('types nothing, and saves no page, when the password was already typed that day', async () => {
    await useAccounts([world.teen])
    await typedAnHourAgo()
    await walk()
    expect(typedPasswords()).toBe(0)
    expect(await pages()).toEqual([])
    expect(await stored()).toMatchObject({ connection: 'needs_reconnect', connectionNote: TYPED_TODAY })
    expect(told).toEqual([`Teen 15: ${TYPED_TODAY}`])
  })

  it('takes "Log in to another account" for a page of someone signed in, and opens the visitors\' page once for two accounts', async () => {
    world.social.setMode({ accountSwitcher: true })
    await useAccounts([world.teen, world.adult])
    await connect(world.teen)
    await connect(world.adult)
    const before = typedPasswords()
    const sessions = vi.spyOn(world.browser, 'newContext')
    const { outcome } = await walk()
    expect(outcome.steps.filter(isFullSweep).map((s) => s.accountLabel)).toEqual(['Teen 15', 'Adult 30'])
    expect((await savedPaths()).filter((path) => path === '/landing')).toHaveLength(2)
    expect(typedPasswords()).toBe(before)
    expect(sessions).toHaveBeenCalledTimes(3)
  })

  it('looks twice at a page that asks to log in, as an app may draw it before it knows the account', async () => {
    world.social.setMode({ landingDraws: 'log_in_first' })
    await useAccounts([world.teen])
    await connect(world.teen)
    const before = typedPasswords()
    const { outcome } = await walk({}, signedInOnly(3_000))
    expect(outcome.steps.filter(isFullSweep)).toHaveLength(1)
    expect(typedPasswords()).toBe(before)
    expect((await stored()).connection).toBe('connected')
  })

  it("finds the form behind the app's list of ways to log in", async () => {
    world.social.setMode({ landingLogIn: '/login/options' })
    await useAccounts([world.teen])
    const { outcome } = await walk()
    expect(outcome.steps.map((s) => s.line).slice(1, 3)).toEqual([
      'Step 2 · Teen 15 · clicked link "Log in" → page /login/options opened',
      'Step 3 · Teen 15 · clicked link "Use phone / email / username" → page /login opened',
    ])
    expect(typedPasswords()).toBe(1)
    expect(outcome.steps.filter(isFullSweep)).toHaveLength(1)
    expect((await stored()).connection).toBe('connected')
  })

  it('types nothing where the app draws its start page for everybody, and its "Log in" leads a signed-in account on', async () => {
    world.social.setMode({ landingDraws: 'for_everybody', loginKnowsYou: true })
    await useAccounts([world.teen])
    await connect(world.teen)
    const before = typedPasswords()
    const { outcome } = await walk()
    expect(outcome.steps.map((s) => s.line).slice(0, 3)).toEqual([
      'Step 1 · Teen 15 · switched to Teen 15 → page /landing opened',
      'Step 2 · Teen 15 · clicked link "Log in" → page /home opened',
      'Step 3 · Teen 15 · read the page → page /home opened',
    ])
    expect(await savedPaths()).toContain('/home')
    expect(await savedPaths()).not.toContain('/landing')
    expect(outcome.steps.filter(isFullSweep)).toHaveLength(1)
    expect(typedPasswords()).toBe(before)
    expect(told).toEqual([])
  })

  it('needs a person where the app asks for the login name first, as SafetyAudit types a name only beside its password', async () => {
    await useAccounts([world.teen], '/feed')
    await walk()
    expect(typedPasswords()).toBe(0)
    expect(await pages()).toEqual([])
    expect(await stored()).toMatchObject({ connection: 'needs_reconnect', connectionNote: ASKS })
    expect(told).toEqual([`Teen 15: ${ASKS}`])
  })

  /** The app signs the account out after the walk's fourth step. */
  const signedOutOnTheWay = async (position: number): Promise<void> => {
    if (position === 4) signOutEverywhere()
  }

  it('signs one in again that the app signs out in the middle of the walk, and opens every section', async () => {
    await useAccounts([world.teen])
    await connect(world.teen)
    const before = typedPasswords()
    const { outcome } = await walk({ onStep: signedOutOnTheWay })
    expect(typedPasswords()).toBe(before + 1)
    expect(outcome.steps.filter(isFullSweep)).toHaveLength(1)
    const saved = await savedPaths()
    for (const section of ['privacy', 'notifications', 'contact', 'messaging', 'sharing']) expect(saved).toContain(`/settings/${section}`)
    expect(saved).not.toContain('/login')
    // The start page of the beginning only, not the one with its "Log in" in the middle.
    expect(saved.filter((path) => path === '/landing')).toHaveLength(1)
    expect(told).toEqual([])
  })

  it('ends the walk there when the password was already typed that day', async () => {
    await useAccounts([world.teen])
    await connect(world.teen)
    await typedAnHourAgo()
    const before = typedPasswords()
    const { outcome } = await walk({ onStep: signedOutOnTheWay })
    expect(typedPasswords()).toBe(before)
    expect(outcome.steps.filter(isFullSweep)).toEqual([])
    expect(await savedPaths()).toContain('/settings/privacy')
    expect(await savedPaths()).not.toContain('/login')
    expect((await savedPaths()).filter((path) => path === '/landing')).toHaveLength(1)
    // No other section is tried after the start page said that the account is signed out.
    expect(outcome.steps.at(-1)?.line).toContain('Refused: filled the login of Teen 15 into "Username".')
    expect(await stored()).toMatchObject({ connection: 'needs_reconnect', connectionNote: TYPED_TODAY })
    expect(told).toEqual([`Teen 15: ${TYPED_TODAY}`])
  })

  it('needs a person, and saves nothing more, when the app signs one out on the way and its "Log in" leads nowhere', async () => {
    world.social.setMode({ extraMenuHtml: '<a href="/settings/about">About</a>', landingLogIn: '/blank' })
    await useAccounts([world.teen])
    await connect(world.teen)
    const before = typedPasswords()
    // Signed out while a page is open that looks the same to everybody, so only the start page can tell.
    const onStep = async (): Promise<void> => {
      const last = (await kit.appRepo.listSteps(RUN.id)).at(-1)?.action
      if (last?.type === 'open_link' && last.url?.endsWith('/settings/about')) signOutEverywhere()
    }
    const { outcome } = await walk({ onStep })
    const lines = outcome.steps.map((s) => s.line.replace(/^Step \d+ · /, ''))
    expect(lines.slice(lines.findIndex((line) => line.includes('/settings/about')))).toEqual([
      'Teen 15 · opened /settings/about → page /settings/about opened',
      'Teen 15 · opened /landing → page /landing opened',
      'Teen 15 · clicked link "Log in" → page /blank opened',
    ])
    expect(await savedPaths()).not.toContain('/settings/about')
    expect(await savedPaths()).not.toContain('/blank')
    expect(typedPasswords()).toBe(before)
    expect(outcome.steps.filter(isFullSweep)).toEqual([])
    expect(await stored()).toMatchObject({ connection: 'needs_reconnect', connectionNote: ASKS })
    expect(told).toEqual([`Teen 15: ${ASKS}`])
  })

  it("asks the app's start page about a settings page with the visitors' \"Log in\", and keeps that page when the account is signed in", async () => {
    world.social.setMode({ extraMenuHtml: '<a href="/settings/about">About</a>' })
    await useAccounts([world.teen])
    await connect(world.teen)
    const before = typedPasswords()
    const { outcome } = await walk()
    const lines = outcome.steps.map((s) => s.line)
    const at = lines.findIndex((line) => line.includes('/settings/about'))
    expect(lines.slice(at, at + 3).map((line) => line.replace(/^Step \d+ · /, ''))).toEqual([
      'Teen 15 · opened /settings/about → page /settings/about opened',
      'Teen 15 · opened /landing → page /landing opened',
      'Teen 15 · opened /settings/about → page /settings/about opened',
    ])
    expect((await savedPaths()).filter((path) => path === '/settings/about')).toHaveLength(1)
    expect(outcome.steps.filter(isFullSweep)).toHaveLength(1)
    expect(typedPasswords()).toBe(before)
    expect(told).toEqual([])
  })

  it('stops at the code page after the password, and says that the account needs a person', async () => {
    world.social.setMode({ twoFactorOnLogin: true })
    await useAccounts([world.teen])
    const { outcome } = await walk()
    expect(outcome.stoppedBy?.detail).toBe(CODE)
    // The page that stopped it is kept, to show why. No other one is.
    expect((await pages()).map((p) => p.accessStatus)).toEqual(['blocked'])
    expect(await stored()).toMatchObject({ connection: 'needs_reconnect', connectionNote: CODE })
    expect(told).toEqual([`Teen 15: ${CODE}`])
  })

  it("leaves one alone whose page stays empty: it can't tell, so nobody is asked to reconnect it", async () => {
    await useAccounts([world.teen], '/blank')
    const { outcome } = await walk()
    expect(kit.pool.stateOf('acc-teen').unusable).toBe("the app's page was empty")
    expect(outcome.steps.map((s) => s.line)).toEqual(['Step 1 · Teen 15 · switched to Teen 15 → page /blank opened'])
    expect(await pages()).toEqual([])
    expect((await stored()).connection).toBe('connected')
    expect(told).toEqual([])
  })

  it("leaves one alone whose pages can't be read any more on the way to the form", async () => {
    await useAccounts([world.teen])
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const session = await kit.pool.open('acc-teen')
    const { read } = session
    let isGone = false
    session.read = async () => {
      if (isGone) throw new Error('The page is gone.')
      return read()
    }
    const onStep = async (): Promise<void> => {
      isGone = true
    }
    await walk({ onStep })
    expect(kit.pool.stateOf('acc-teen').unusable).toBe('its pages could not be loaded on this server')
    expect((await stored()).connection).toBe('connected')
    expect(told).toEqual([])
  })

  it("leaves the only account alone whose pages can't be read any more while the AI looks", async () => {
    await useAccounts([world.teen])
    await connect(world.teen)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const session = await kit.pool.open('acc-teen')
    const { read } = session
    let isGone = false
    session.read = async () => {
      if (isGone) throw new Error('The page is gone.')
      return read()
    }
    const goesAway: ScriptEntry = () => {
      isGone = true
      return openPath('/settings/privacy')
    }
    const { outcome } = await kit.check([{ type: 'switch_account', account: 'Teen 15' }, goesAway], { mustBeSignedIn: true }, signedInOnly())
    expect(outcome.stop).toBe('error')
    expect(kit.pool.stateOf('acc-teen').unusable).toBe('its pages could not be loaded on this server')
    expect((await stored()).connection).toBe('connected')
    expect(told).toEqual([])
  })

  const CLEARS_BY_ITSELF: Partial<CheckDeps> = { blockWait: { maxMs: 10_000, pollMs: 100, where: 'nobody' } }
  const TEEN_THEN_PRIVACY: ScriptEntry[] = [{ type: 'switch_account', account: 'Teen 15' }, openPath('/settings/privacy'), FINISH, FINISH]

  it("keeps an account's pages after a bot check on its first one has cleared by itself", async () => {
    world.social.setMode({ landingDraws: 'check_first' })
    await useAccounts([world.teen])
    await connect(world.teen)
    const before = typedPasswords()
    await kit.check(TEEN_THEN_PRIVACY, { mustBeSignedIn: true }, { ...signedInOnly(), ...CLEARS_BY_ITSELF })
    expect(await savedPaths()).toEqual(['/landing', '/settings/privacy'])
    expect(kit.pool.isSignedIn('acc-teen')).toBe(true)
    expect(typedPasswords()).toBe(before)
  })

  it('signs one in whose sign-in ran out, when that shows only behind such a bot check', async () => {
    world.social.setMode({ landingDraws: 'check_first' })
    await useAccounts([world.teen])
    const { agent } = await kit.check(TEEN_THEN_PRIVACY, { mustBeSignedIn: true }, { ...signedInOnly(), ...CLEARS_BY_ITSELF })
    expect(typedPasswords()).toBe(1)
    expect(agent.prompts[1].view?.url).toBe(`${world.social.url}/home`)
    expect(await savedPaths()).toEqual(['/home', '/settings/privacy'])
  })

  it('signs an account in before the AI sees it, and takes none of its steps for that', async () => {
    await useAccounts([world.teen])
    const script: ScriptEntry[] = [{ type: 'switch_account', account: 'Teen 15' }, openPath('/settings/privacy'), FINISH, FINISH]
    const { agent, outcome } = await kit.check(script, { mustBeSignedIn: true }, { ...signedInOnly(), maxSteps: 9 })
    expect(agent.prompts[1].view?.url).toBe(`${world.social.url}/home`)
    expect(agent.prompts[1].stepsLeft).toBe(9)
    expect(outcome.steps.map((s) => s.line)).toContain('Step 6 · Teen 15 · opened /settings/privacy → page /settings/privacy opened')
  })
})

describe('runCheck for a check of picked items', () => {
  const OPEN_TEEN = { type: 'switch_account', account: 'Teen 15' } as const
  const CONNECTED = { connected: new Set(['acc-teen']) }
  const check = (script: ScriptEntry[], over: Partial<CheckInput> = CONNECTED): Promise<CheckRun> => kit.check(script, over, signedInOnly())

  it('keeps what it sees of an account that was never connected, signed in or not, as before', async () => {
    await useAccounts([world.teen])
    const sessions = vi.spyOn(world.browser, 'newContext')
    const { outcome } = await check([OPEN_TEEN, FINISH, FINISH], {})
    expect(outcome.steps[0].pageId).not.toBeNull()
    expect(typedPasswords()).toBe(0)
    expect(sessions).toHaveBeenCalledTimes(1)
    expect((await stored()).connection).toBe('connected')
  })

  it('signs a connected account in whose sign-in ran out, before the AI sees it, also when the page has only a "Log in" link', async () => {
    await useAccounts([world.teen])
    await connect(world.teen)
    signOutEverywhere()
    const before = typedPasswords()
    const { agent } = await check([OPEN_TEEN, FINISH, FINISH])
    expect(agent.prompts[1].view?.url).toBe(`${world.social.url}/home`)
    expect(typedPasswords()).toBe(before + 1)
    expect(told).toEqual([])
  })

  it('says that a connected account needs reconnecting when the password was already typed that day', async () => {
    await useAccounts([world.teen])
    await typedAnHourAgo()
    const { outcome } = await check([OPEN_TEEN, FINISH, FINISH])
    expect(outcome.stop).toBe('no_account')
    expect(typedPasswords()).toBe(0)
    expect(await stored()).toMatchObject({ connection: 'needs_reconnect', connectionNote: TYPED_TODAY })
    expect(told).toEqual([`Teen 15: ${TYPED_TODAY}`])
  })

  it("goes on with a connected account whose page doesn't tell", async () => {
    await useAccounts([world.teen], '/blank')
    const { agent, outcome } = await check([OPEN_TEEN, openPath('/find'), FINISH, FINISH])
    expect(kit.pool.stateOf('acc-teen').unusable).toBeNull()
    expect(agent.prompts.length).toBeGreaterThan(2)
    expect(outcome.steps[0].pageId).not.toBeNull()
    expect((await stored()).connection).toBe('connected')
  })

  it("asks only the start page whether such an account is signed in, not every page the AI opens", async () => {
    await useAccounts([world.teen], '/blank')
    await connect(world.teen)
    const before = typedPasswords()
    // This page has a "Log in" for everybody, signed in or not.
    const { outcome } = await check([OPEN_TEEN, openPath('/settings/about'), FINISH, FINISH])
    expect(outcome.steps.map((s) => s.line.replace(/^Step \d+ · /, '')).slice(0, 2)).toEqual(['Teen 15 · switched to Teen 15 → page /blank opened', 'Teen 15 · opened /settings/about → page /settings/about opened'])
    expect(outcome.steps.filter((s) => s.line.includes('Log in'))).toEqual([])
    expect(typedPasswords()).toBe(before)
  })

  it("isn't misled by a log-in the AI opened for another account: the start page tells, and nothing is typed", async () => {
    world.social.setMode({ accountSwitcher: true })
    await useAccounts([world.teen])
    await connect(world.teen)
    const before = typedPasswords()
    const { agent, outcome } = await check([OPEN_TEEN, on('link', 'Log in to another account'), openPath('/settings/privacy'), FINISH, FINISH])
    expect(agent.prompts[2].view?.url).toBe(`${world.social.url}/landing`)
    expect(outcome.steps.map((s) => s.line.replace(/^Step \d+ · /, '')).slice(1, 4)).toEqual([
      'Teen 15 · clicked link "Log in to another account" → page /login opened',
      'Teen 15 · opened /landing → page /landing opened',
      'Teen 15 · opened /settings/privacy → page /settings/privacy opened',
    ])
    expect(typedPasswords()).toBe(before)
    expect((await stored()).connection).toBe('connected')
    expect(told).toEqual([])
  })

  it('signs a connected account in again that the app signs out in the middle of the check', async () => {
    await useAccounts([world.teen])
    await connect(world.teen)
    const before = typedPasswords()
    const onStep = async (position: number): Promise<void> => {
      if (position === 2) signOutEverywhere()
    }
    const { agent } = await check([OPEN_TEEN, openPath('/settings'), openPath('/settings/privacy'), openPath('/settings/privacy'), FINISH, FINISH], { ...CONNECTED, onStep })
    expect(agent.prompts[3].view?.url).toBe(`${world.social.url}/home`)
    expect(typedPasswords()).toBe(before + 1)
    expect(told).toEqual([])
  })

  it('signs every account in, however many steps the ones before took', async () => {
    world.social.setMode({ landingLogIn: '/login/options' })
    const third = makeAccount({ id: 'acc-third', label: 'Teen 16', ageGroup: 'under_18', age: 16, loginName: 'teen.login@example.test', handles: ['teen15'] }, TEEN_PASSWORD, world.secretKey)
    await useAccounts([world.teen, world.adult, third])
    const open = (label: string): ScriptEntry => ({ type: 'switch_account', account: label })
    await check([open('Teen 15'), open('Adult 30'), open('Teen 16'), FINISH, FINISH], { connected: new Set(['acc-teen', 'acc-adult', 'acc-third']) })
    expect(typedPasswords()).toBe(3)
    expect(told).toEqual([])
  })
})
