import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CheckDeps } from '../../../../src/features/evidence/appCheck.js'
import { createPasswordGate, type PasswordGate } from '../../../../src/features/evidence/appConnection.js'
import { openSignIn, sealSignIn, type SavedSignIn } from '../../../../src/features/evidence/appSignIn.js'
import type { AppSource, TestAccount } from '../../../../src/features/evidence/appTypes.js'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { makeAccount, PROJECT_ID, startAppWorld, TEEN_PASSWORD, type AppWorld } from '../../../fixtures/appWorld.js'
import { createCheckKit, on, openPath, RUN, type CheckKit } from '../../../fixtures/checkWorld.js'
import { refOf, type ScriptEntry } from '../../../fixtures/fakeAgent.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'

/**
 * The check loop with the gate every run has: a saved password is typed at most once a day, and what the app answers decides
 * whether the account is connected or needs a person.
 */
vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 3 })

const STILL_ASKS = 'The app still asks this account to log in after its login name and password were typed.'
const TYPED_TODAY = 'The app asks this account to log in again, and SafetyAudit types a password at most once a day.'
const CODE = 'The page asks for a 2-factor or login code.'
const NOT_USABLE = "Teen 15 can't be used in this run: "
const STILL_ASKS_REFUSAL = `${NOT_USABLE}the app still asks this account to log in after its login name and password were typed`
const TYPED_TODAY_REFUSAL = `${NOT_USABLE}the app asks this account to log in again, and SafetyAudit types a password at most once a day`

const FINISH = { type: 'finish', observations: 'Seen.', evidenceSteps: [] } as const
const TEEN = { type: 'switch_account', account: 'Teen 15' } as const
const ADULT = { type: 'switch_account', account: 'Adult 30' } as const
const fill = (field: 'login' | 'password'): ScriptEntry => (p) => ({
  type: 'fill_credential',
  ref: refOf(p, 'textbox', field === 'login' ? 'Username' : 'Password'),
  account: 'Teen 15',
  field,
})

/** The app ends every session, and the AI opens one more page. */
const signedOutThen: ScriptEntry = () => {
  world.social.setMode({ expireSessions: true })
  return openPath('/settings/privacy')
}

let world: AppWorld
let kit: CheckKit
let gate: PasswordGate
let told: string[]

beforeEach(async () => {
  world = await startAppWorld()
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

/** A check kit whose accounts and sign-ins are stored, and the gate over them. */
async function useKit(accounts: TestAccount[] = [world.teen, world.adult], app: AppSource = world.app): Promise<void> {
  kit = createCheckKit(world, accounts, app, { keepSignIns: true })
  for (const account of accounts) await kit.appRepo.addTestAccount(account)
  gate = createPasswordGate({
    appRepo: kit.appRepo,
    onNeedsPerson: async (account, why) => {
      told = [...told, `${account.label}: ${why}`]
    },
  })
}

/** What a run gives each check: SafetyAudit signs in by itself, through the gate. */
const gated = (over: Partial<CheckDeps> = {}): Partial<CheckDeps> => ({ passwordGate: gate, autoSignIn: true, ...over })
const wrongTeen = (): TestAccount =>
  makeAccount({ id: 'acc-teen', label: 'Teen 15', ageGroup: 'under_18', age: 15, loginName: 'teen.login@example.test', handles: ['teen15'] }, 'Not-The-Password', world.secretKey)

const teenAccount = async (): Promise<TestAccount> => (await kit.appRepo.getTestAccount('acc-teen')) as TestAccount
const attempts = () => world.social.state().loginAttempts
const savedSid = async (): Promise<string | undefined> => {
  const blob = await kit.appRepo.getSavedSignIn('acc-teen')
  return blob === null ? undefined : openSignIn(blob, world.secretKey, PROJECT_ID, 'acc-teen')?.cookies.find((c) => c.name === 'sid')?.value
}
/** Whether the practice app still takes this session. */
async function works(sid: string | undefined): Promise<boolean> {
  const res = await fetch(`${world.social.url}/home`, { headers: { cookie: `sid=${sid}` }, redirect: 'manual' })
  return res.status === 200
}

/** Keeps a working sign-in for the teen account, as an earlier run did. */
async function keepGoodSignIn(): Promise<string> {
  const res = await fetch(`${world.social.url}/login`, {
    method: 'POST',
    body: new URLSearchParams({ username: world.teen.loginName, password: TEEN_PASSWORD }),
    redirect: 'manual',
  })
  const sid = /sid=([0-9a-f]+)/.exec(res.headers.get('set-cookie') ?? '')?.[1] ?? ''
  const signIn: SavedSignIn = { cookies: [{ name: 'sid', value: sid, domain: '127.0.0.1', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' }], origins: [] }
  await kit.appRepo.setSavedSignIn('acc-teen', sealSignIn(signIn, world.secretKey, PROJECT_ID, 'acc-teen'))
  return sid
}

describe('runCheck: a password the app refuses', () => {
  it("is typed once: the step says why the account can't be used, and the AI's own second try is refused", async () => {
    await useKit([wrongTeen(), world.adult])
    const { outcome } = await kit.check([TEEN, fill('password'), FINISH], {}, gated())
    expect(attempts()).toEqual([{ handle: 'teen15', ok: false }])
    expect(outcome.steps[3].line).toContain(STILL_ASKS_REFUSAL)
    expect(outcome.steps[4]).toMatchObject({ outcome: 'refused', refusalReason: STILL_ASKS_REFUSAL })
    expect(await teenAccount()).toMatchObject({ connection: 'needs_reconnect', connectionNote: STILL_ASKS })
    expect(told).toEqual([`Teen 15: ${STILL_ASKS}`])
  })

  it('is not sent again by pressing the form\'s button once more, whatever the button is called', async () => {
    world.social.setMode({ signInButton: 'Continue' })
    await useKit([wrongTeen(), world.adult])
    const { outcome } = await kit.check([TEEN, fill('login'), fill('password'), on('button', 'Continue'), on('button', 'Continue'), FINISH], {}, gated({ autoSignIn: false }))
    expect(attempts()).toHaveLength(1)
    expect(outcome.steps[4]).toMatchObject({ outcome: 'refused', refusalReason: STILL_ASKS_REFUSAL })
  })

  it('is typed once in a run although the form\'s button has a name SafetyAudit doesn\'t know', async () => {
    world.social.setMode({ signInButton: 'Entrar' })
    await useKit([wrongTeen(), world.adult])
    const items = [await kit.check([TEEN, on('button', 'Entrar'), FINISH, FINISH], {}, gated()), await kit.check([TEEN, FINISH, FINISH], {}, gated())]
    expect(attempts()).toEqual([{ handle: 'teen15', ok: false }])
    expect(items[0].outcome.steps[3].line).toContain(STILL_ASKS_REFUSAL)
    expect(items[1].outcome.steps[0]).toMatchObject({ outcome: 'refused', refusalReason: STILL_ASKS_REFUSAL })
    expect(told).toEqual([`Teen 15: ${STILL_ASKS}`])
  })

  it('is typed once although nobody saw the form being sent', async () => {
    await useKit()
    const again: ScriptEntry[] = [openPath('/welcome'), openPath('/login'), fill('login'), fill('password')]
    const { outcome } = await kit.check([TEEN, fill('login'), fill('password'), ...again, FINISH, FINISH], {}, gated({ autoSignIn: false }))
    expect(outcome.steps.slice(1, 6).map((s) => s.outcome)).toEqual(['done', 'done', 'done', 'done', 'done'])
    expect(outcome.steps[6]).toMatchObject({ outcome: 'refused', refusalReason: TYPED_TODAY_REFUSAL })
  })

  it('is recorded with what the app says when it locks the account out', async () => {
    world.social.setMode({ lockout: { handles: ['teen15'], message: 'Maximum number of attempts reached. Try again later.' } })
    await useKit()
    const { outcome } = await kit.check([TEEN, FINISH, FINISH], {}, gated())
    expect(attempts()).toHaveLength(1)
    expect(outcome.steps[3].line).toContain(`${NOT_USABLE}the app says there were too many sign-in attempts`)
    expect(told).toEqual(['Teen 15: The app says there were too many sign-in attempts.'])
  })
})

describe('runCheck: a password the app takes', () => {
  it('connects the account, and keeps its sign-in at once', async () => {
    await useKit()
    let keptDuringCheck = false
    const { outcome } = await kit.check([TEEN, openPath('/settings'), FINISH, FINISH], {
      onStep: async (position) => {
        if (position === 5) keptDuringCheck = await works(await savedSid())
      },
    }, gated())
    expect(outcome.steps[3].line).toBe('Step 4 · Teen 15 · clicked button "Sign in" → page /home opened')
    expect(keptDuringCheck).toBe(true)
    expect(await teenAccount()).toMatchObject({ connection: 'connected', connectionNote: null })
    expect(told).toEqual([])
  })

  it("connects the account too when the form's button has a name SafetyAudit doesn't know", async () => {
    world.social.setMode({ signInButton: 'Entrar' })
    await useKit()
    await kit.check([TEEN, on('button', 'Entrar'), FINISH, FINISH], {}, gated())
    expect(attempts()).toEqual([{ handle: 'teen15', ok: true }])
    expect(await teenAccount()).toMatchObject({ connection: 'connected', connectionNote: null })
    expect(await works(await savedSid())).toBe(true)
  })

  it('gives an app that shows its form for 3 more seconds the time to answer', async () => {
    world.social.setMode({ slowLoginMs: 3_000 })
    await useKit()
    const { outcome } = await kit.check([TEEN, FINISH, FINISH], {}, gated({ signInWaitMs: 8_000 }))
    expect(outcome.steps[3].line).toBe('Step 4 · Teen 15 · clicked button "Sign in" → page /home opened')
    expect(attempts()).toHaveLength(1)
    expect((await teenAccount()).connection).toBe('connected')
    expect(kit.pool.stateOf('acc-teen').unusable).toBeNull()
  })
})

describe('runCheck: a code page after the password', () => {
  const live = (maxMs: number) => ({ blockWait: { maxMs, pollMs: 100, where: 'live_view' as const } })

  it('nobody clears: the account needs a person, for that reason', async () => {
    world.social.setMode({ twoFactorOnLogin: true })
    await useKit()
    const { outcome } = await kit.check([TEEN, FINISH, FINISH], {}, gated(live(500)))
    expect(outcome.stoppedBy?.detail).toBe(CODE)
    expect(await teenAccount()).toMatchObject({ connection: 'needs_reconnect', connectionNote: CODE })
    expect(told).toEqual([`Teen 15: ${CODE}`])
    expect(await savedSid()).toBeUndefined()
  })

  it('a person clears: the account is signed in and connected, and the check goes on', async () => {
    world.social.setMode({ twoFactorOnLogin: true })
    await useKit()
    /** Types the code once the check waits for it, as the live view lets a person do. */
    const typeTheCode = async (): Promise<void> => {
      await vi.waitFor(async () => {
        const lines = (await kit.appRepo.listSteps(RUN.id)).map((s) => s.line)
        if (!lines.some((line) => /waiting for you/i.test(line))) throw new Error('the check is not waiting yet')
      }, { timeout: 30_000, interval: 100 })
      const page = kit.pool.get('acc-teen')?.page
      await page?.getByLabel('Code').fill('123456')
      await page?.getByRole('button', { name: 'Verify' }).click()
    }
    const [{ outcome }] = await Promise.all([kit.check([TEEN, FINISH, FINISH], {}, gated(live(20_000))), typeTheCode()])
    expect(outcome.stoppedBy).toBeNull()
    expect(await teenAccount()).toMatchObject({ connection: 'connected', connectionNote: null })
    expect(await works(await savedSid())).toBe(true)
    expect(told).toEqual([])
  })
})

describe('runCheck: whether the password may be typed', () => {
  it('types nothing when it was typed earlier that day, and goes on with the other account', async () => {
    await useKit()
    await kit.appRepo.updateTestAccount('acc-teen', { connection: 'connected', passwordTriedAt: new Date(Date.now() - 3_600_000).toISOString() })
    const { outcome } = await kit.check([TEEN, ADULT, FINISH, FINISH], {}, gated())
    expect(outcome.steps[1]).toMatchObject({ outcome: 'refused', refusalReason: TYPED_TODAY_REFUSAL })
    expect(attempts()).toEqual([{ handle: 'adult30', ok: true }])
    expect(told).toEqual([`Teen 15: ${TYPED_TODAY}`])
  })

  it("does not use up the day's try for a step that is refused anyway", async () => {
    await useKit()
    const intoTheWrongField: ScriptEntry = (p) => ({ type: 'fill_credential', ref: refOf(p, 'button', 'Sign in'), account: 'Teen 15', field: 'login' })
    const { outcome } = await kit.check([TEEN, intoTheWrongField, FINISH, FINISH], {}, gated({ autoSignIn: false }))
    expect(outcome.steps[1].outcome).toBe('refused')
    expect((await teenAccount()).passwordTriedAt).toBeNull()
  })
})

describe('runCheck: a page of the app with a password field', () => {
  const PASSWORD_PAGE = openPath('/settings/password')
  const fillCurrent: ScriptEntry = (p) => ({ type: 'fill_credential', ref: refOf(p, 'textbox', 'Current password'), account: 'Teen 15', field: 'password' })
  const IS_SIGNED_IN = "Teen 15 is signed in and this page is no log-in, so its login name and password aren't typed here."

  it('is no log-in for an account that is signed in: nothing is typed there, and the account stays connected', async () => {
    await useKit([world.teen])
    const { outcome } = await kit.check([TEEN, PASSWORD_PAGE, fillCurrent, FINISH, FINISH], {}, gated())
    expect(attempts()).toEqual([{ handle: 'teen15', ok: true }])
    // Switched, signed in with three steps, then the page: SafetyAudit types nothing by itself, and the AI may not.
    expect(outcome.steps.slice(4, 6)).toMatchObject([{ action: { type: 'open_link' }, outcome: 'done' }, { outcome: 'refused', refusalReason: IS_SIGNED_IN }])
    expect((await teenAccount()).connection).toBe('connected')
    expect(kit.pool.stateOf('acc-teen').unusable).toBeNull()
    expect(told).toEqual([])
  })

  it("does not use up the day's try of an account that opened signed in", async () => {
    await useKit([world.teen], { ...world.app, appUrl: `${world.social.url}/start` })
    await keepGoodSignIn()
    const { outcome } = await kit.check([TEEN, PASSWORD_PAGE, FINISH, FINISH], {}, gated())
    expect(outcome.steps.some((s) => s.action.type === 'fill_credential')).toBe(false)
    expect((await teenAccount()).passwordTriedAt).toBeNull()
  })
})

describe('runCheck: no account left', () => {
  it('ends without asking the AI again, and has nothing to judge when no account was ever signed in', async () => {
    await useKit([wrongTeen()])
    const { outcome, agent } = await kit.check([TEEN, FINISH, FINISH], {}, gated())
    expect(agent.prompts).toHaveLength(1)
    expect(outcome).toMatchObject({ stop: 'no_account', finished: false, stoppedBy: null })
  })

  it('ends with what was seen when the app signs the only account out during the check', async () => {
    await useKit([world.teen])
    const { outcome, agent } = await kit.check([TEEN, openPath('/settings'), signedOutThen, FINISH], {}, gated())
    expect(attempts()).toHaveLength(1)
    expect(agent.prompts).toHaveLength(3)
    expect(outcome).toMatchObject({ stop: null, finished: false, stoppedBy: null })
    expect(outcome.steps.at(-1)).toMatchObject({ outcome: 'refused', refusalReason: TYPED_TODAY_REFUSAL })
  })

  it('asks the AI nothing at all when every account was set aside before the check', async () => {
    await useKit([world.teen])
    kit.pool.markUnusable('acc-teen', 'it needs reconnecting')
    const { outcome, agent } = await kit.check([TEEN], {}, gated())
    expect(agent.prompts).toHaveLength(0)
    expect(outcome.stop).toBe('no_account')
  })
})

describe('runCheck: which sign-ins are kept', () => {
  const at = (path: string): AppSource => ({ ...world.app, appUrl: `${world.social.url}${path}` })

  it('keeps the renewed sign-in of an account that opens signed in, although nothing was typed', async () => {
    world.social.setMode({ renewSessions: true })
    await useKit(undefined, at('/start'))
    const old = await keepGoodSignIn()
    await kit.check([TEEN, FINISH, FINISH], {}, gated())
    await kit.pool.closeAll()
    expect(await works(old)).toBe(false)
    expect(await works(await savedSid())).toBe(true)
  })

  it.each(['/start', '/landing'])('leaves the stored one alone when the account opens signed out on %s', async (path) => {
    await useKit(undefined, at(path))
    await keepGoodSignIn()
    const kept = await kit.appRepo.getSavedSignIn('acc-teen')
    world.social.setMode({ expireSessions: true })
    await kit.check([TEEN, FINISH, FINISH], {}, gated({ autoSignIn: false }))
    await kit.pool.closeAll()
    expect(await kit.appRepo.getSavedSignIn('acc-teen')).toBe(kept)
  })

  it('leaves the stored one alone when the app signs the account out later in the check', async () => {
    await useKit()
    let kept: string | null = null
    await kit.check([TEEN, openPath('/settings'), signedOutThen, FINISH, FINISH], {
      onStep: async (position) => {
        if (position === 5) kept = await kit.appRepo.getSavedSignIn('acc-teen')
      },
    }, gated())
    await kit.pool.closeAll()
    expect(kept).not.toBeNull()
    expect(await kit.appRepo.getSavedSignIn('acc-teen')).toBe(kept)
  })
})

describe('runCheck: a settings walk the app signs out of', () => {
  it('stops at the log-in form, and does not claim that every section was opened', async () => {
    world.social.setMode({ settingsMenu: true })
    await useKit([world.teen])
    const { outcome } = await kit.check([FINISH, FINISH], {
      tour: true,
      onStep: async (position) => {
        // Signed in (steps 1 to 4), then the settings page and one section.
        if (position === 6) world.social.setMode({ expireSessions: true })
      },
    }, gated({ autoOpenSettings: true }))
    const lines = outcome.steps.map((s) => s.line)
    // The switch in step 1 shows the form too: only the walk's own openings count.
    expect(lines.filter((line) => /opened \/settings\S* → page \/login opened/.test(line))).toHaveLength(1)
    expect(lines.some((line) => line.includes('checked the settings sections'))).toBe(false)
  })
})
