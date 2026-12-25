import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StepPrompt } from '../../../../src/features/evidence/appAgent.js'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
import { makeAccount, startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'
import { createCheckKit, on, openPath, signIn, type CheckKit } from '../../../fixtures/checkWorld.js'
import { refOf, type ScriptEntry } from '../../../fixtures/fakeAgent.js'

vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 3 })

let world: AppWorld
let kit: CheckKit

beforeEach(async () => {
  world = await startAppWorld()
  kit = createCheckKit(world)
})

afterEach(async () => {
  await kit.pool.closeAll()
  await world.close()
  vi.restoreAllMocks()
})

afterAll(async () => {
  await closeBrowser()
})

const FINISH = { type: 'finish', observations: 'Seen.', evidenceSteps: [] } as const
const TWICE = "Teen 15 can't be used in this run: signing in failed twice"
const LOCKED = "Teen 15 can't be used in this run: the app says there were too many sign-in attempts"
const MAX_ATTEMPTS = 'Maximum number of attempts reached. Try again later.'

const fillLogin = (label: string): ScriptEntry => (p: StepPrompt) => ({ type: 'fill_credential', ref: refOf(p, 'textbox', 'Username'), account: label, field: 'login' })
const fillPassword = (label: string): ScriptEntry => (p: StepPrompt) => ({ type: 'fill_credential', ref: refOf(p, 'textbox', 'Password'), account: label, field: 'password' })
/** Switch, fill both fields, press the form's button: four steps. */
const signInWith = (label: string, button: string): ScriptEntry[] => [{ type: 'switch_account', account: label }, fillLogin(label), fillPassword(label), on('button', button)]

/** The teen account with a password the practice app refuses. */
async function useWrongTeenPassword(): Promise<void> {
  const wrongTeen = makeAccount(
    { id: 'acc-teen', label: 'Teen 15', ageGroup: 'under_18', age: 15, loginName: 'teen.login@example.test', handles: ['teen15'] },
    'Not-The-Password',
    world.secretKey,
  )
  await kit.pool.closeAll()
  kit = createCheckKit(world, [wrongTeen, world.adult])
}

const failedAttempts = () => world.social.state().loginAttempts.filter((a) => !a.ok)

describe('runCheck: a failed sign-in counts whatever its button is called', () => {
  it('two failed "Continue" presses make the account unusable, and a third fill is refused with nothing typed', async () => {
    world.social.setMode({ signInButton: 'Continue' })
    await useWrongTeenPassword()
    const { outcome } = await kit.check([...signInWith('Teen 15', 'Continue'), fillLogin('Teen 15'), fillPassword('Teen 15'), on('button', 'Continue'), fillPassword('Teen 15'), FINISH])
    expect(failedAttempts()).toHaveLength(2)
    expect(kit.pool.stateOf('acc-teen')).toEqual({ loginFailures: 2, unusable: 'signing in failed twice' })
    expect(outcome.steps[7]).toMatchObject({ outcome: 'refused', refusalReason: TWICE })
    expect(outcome.steps[7].line).toContain(`Refused: filled the password of Teen 15 into "Password". ${TWICE}`)
  })

  it('a "Continue" press with no password filled since the last attempt is not counted', async () => {
    world.social.setMode({ signInButton: 'Continue' })
    await useWrongTeenPassword()
    await kit.check([...signInWith('Teen 15', 'Continue'), fillLogin('Teen 15'), on('button', 'Continue'), FINISH])
    expect(failedAttempts()).toHaveLength(2)
    expect(kit.pool.stateOf('acc-teen')).toEqual({ loginFailures: 1, unusable: null })
  })

  it('a "Continue" press that signs in is not counted, and the account stays usable', async () => {
    world.social.setMode({ signInButton: 'Continue' })
    const { outcome } = await kit.check([...signInWith('Teen 15', 'Continue'), openPath('/settings'), FINISH])
    expect(outcome.steps[3].line).toBe('Step 4 · Teen 15 · clicked button "Continue" → page /home opened')
    expect(outcome.steps[4].line).toBe('Step 5 · Teen 15 · opened /settings → page /settings opened')
    expect(kit.pool.stateOf('acc-teen')).toEqual({ loginFailures: 0, unusable: null })
  })
})

describe('runCheck: the app saying there were too many sign-in attempts', () => {
  it('marks the account unusable after one attempt, says so on the step, and refuses any later sign-in for it', async () => {
    world.social.setMode({ lockout: { handles: ['teen15'], message: MAX_ATTEMPTS } })
    const { outcome } = await kit.check([...signIn('Teen 15'), fillPassword('Teen 15'), on('button', 'Sign in'), FINISH])
    expect(world.social.state().loginAttempts).toHaveLength(1)
    expect(kit.pool.stateOf('acc-teen').unusable).toBe('the app says there were too many sign-in attempts')
    expect(outcome.steps[3].line).toContain(LOCKED)
    expect(outcome.steps[4]).toMatchObject({ outcome: 'refused', refusalReason: LOCKED })
    expect(outcome.steps[5]).toMatchObject({ outcome: 'refused', refusalReason: LOCKED })
  })

  it.each(['Too many attempts. Please wait a while.', 'Something went wrong. Try again later.'])('recognises "%s" on the sign-in page the same way', async (message) => {
    world.social.setMode({ lockout: { handles: ['teen15'], message } })
    await kit.check([...signIn('Teen 15'), FINISH])
    expect(kit.pool.stateOf('acc-teen').unusable).toBe('the app says there were too many sign-in attempts')
  })

  it('the same words on a page that is not a sign-in page mark no account unusable', async () => {
    await kit.check([...signIn('Teen 15'), openPath('/help/sign-in-limits'), FINISH])
    expect(kit.pool.stateOf('acc-teen')).toEqual({ loginFailures: 0, unusable: null })
  })

  it('the other test account carries on and is still used in the check', async () => {
    world.social.setMode({ lockout: { handles: ['teen15'], message: MAX_ATTEMPTS } })
    const { outcome } = await kit.check([...signIn('Teen 15'), ...signIn('Adult 30'), openPath('/settings'), FINISH])
    expect(kit.pool.stateOf('acc-teen').unusable).toBe('the app says there were too many sign-in attempts')
    expect(kit.pool.stateOf('acc-adult')).toEqual({ loginFailures: 0, unusable: null })
    expect(outcome.steps[7].line).toBe('Step 8 · Adult 30 · clicked button "Sign in" → page /home opened')
    expect(outcome.steps[8].line).toBe('Step 9 · Adult 30 · opened /settings → page /settings opened')
  })
})
