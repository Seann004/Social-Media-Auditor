import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openSignIn } from '../../../../src/features/evidence/appSignIn.js'
import type { AppAction, TestAccount, TestAccountPatch } from '../../../../src/features/evidence/appTypes.js'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { encryptSecret, secretAad } from '../../../../src/features/evidence/secrets.js'
import { createAppRunKit, type AppRunKit } from '../../../fixtures/appRunWorld.js'
import { PROJECT_ID, startAppWorld, TEEN_PASSWORD, type AppWorld } from '../../../fixtures/appWorld.js'
import { openPath } from '../../../fixtures/checkWorld.js'
import type { ScriptEntry } from '../../../fixtures/fakeAgent.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'

/** Whole app runs: a saved password is typed at most once a day, whatever the app answers, and a person is told once. */
vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 4 })

const TYPED_TODAY = 'The app asks this account to log in again, and SafetyAudit types a password at most once a day.'
const STILL_ASKS = 'The app still asks this account to log in after its login name and password were typed.'
const OPEN_TEEN: AppAction = { type: 'switch_account', account: 'Teen 15' }
const OPEN_ADULT: AppAction = { type: 'switch_account', account: 'Adult 30' }

let world: AppWorld
let kit: AppRunKit
let told: string[]

beforeEach(async () => {
  world = await startAppWorld()
  kit = await createAppRunKit(world)
  told = []
  const tellReconnect = async (account: TestAccount, why: string): Promise<void> => {
    told = [...told, `${account.label}: ${why}`]
  }
  kit.deps.app = { ...(kit.deps.app as NonNullable<typeof kit.deps.app>), autoSignIn: true, notices: { tellReconnect } }
})

afterEach(async () => {
  await world.close()
  vi.restoreAllMocks()
})

afterAll(async () => {
  await closeBrowser()
})

/** The app ends every session, then the AI does this. */
const signedOutThen = (entry: AppAction): ScriptEntry => () => {
  world.social.setMode({ expireSessions: true })
  return entry
}
const teenTries = () => world.social.state().loginAttempts.filter((a) => a.handle === 'teen15')
const teen = async (): Promise<TestAccount> => (await kit.appRepo.getTestAccount('acc-teen')) as TestAccount
const change = (id: string, patch: TestAccountPatch) => kit.appRepo.updateTestAccount(id, patch)
const passwordOf = (password: string): string => encryptSecret(password, world.secretKey, secretAad(PROJECT_ID, 'acc-teen'))
const stepsOf = async (runId: string, itemId: string) => kit.appRepo.listSteps(runId, itemId)

/** Whether the practice app still takes the sign-in stored for the teen account. */
async function storedSignInWorks(): Promise<boolean> {
  const blob = await kit.appRepo.getSavedSignIn('acc-teen')
  const sid = blob === null ? undefined : openSignIn(blob, world.secretKey, PROJECT_ID, 'acc-teen')?.cookies.find((c) => c.name === 'sid')?.value
  const res = await fetch(`${world.social.url}/home`, { headers: { cookie: `sid=${sid}` }, redirect: 'manual' })
  return res.status === 200
}

describe('an app that keeps signing an account out', () => {
  it('gets its password once: the run goes on with the other account, and one person is told once', async () => {
    kit.scripts.i1 = [OPEN_TEEN, signedOutThen(openPath('/settings'))]
    kit.scripts.i2 = [OPEN_TEEN, OPEN_ADULT]
    const run = await kit.run({ checkedItemIds: ['i1', 'i2'] })
    expect(teenTries()).toEqual([{ handle: 'teen15', ok: true }])
    expect(await teen()).toMatchObject({ connection: 'needs_reconnect', connectionNote: TYPED_TODAY })
    expect(told).toEqual([`Teen 15: ${TYPED_TODAY}`])
    // Item 2 is refused the account before anything is opened, and is checked with the other one.
    expect((await stepsOf(run.id, 'i2'))[0]).toMatchObject({ outcome: 'refused', accountLabel: null })
    expect((await kit.appRepo.getTestAccount('acc-adult'))?.connection).toBe('connected')
    expect(run.status).toBe('completed')
  })

  it('gets nothing typed by the next runs that day, and nobody is told again', async () => {
    kit.scripts.i1 = [OPEN_TEEN]
    await kit.run({ checkedItemIds: ['i1'] })
    expect((await teen()).connection).toBe('connected')
    world.social.setMode({ expireSessions: true })
    await kit.run({ checkedItemIds: ['i1'] })
    const third = await kit.run({ checkedItemIds: ['i1'] })
    expect(teenTries()).toHaveLength(1)
    expect(told).toEqual([`Teen 15: ${TYPED_TODAY}`])
    // By then it is known to need a person, so its session isn't even opened.
    expect((await stepsOf(third.id, 'i1'))[0]).toMatchObject({ outcome: 'refused', refusalReason: "Teen 15 can't be used in this run: it needs reconnecting" })
  })

  it('gets one more try once a person has entered a new password', async () => {
    await change('acc-teen', { passwordCiphertext: passwordOf('Not-The-Password') })
    kit.scripts.i1 = [OPEN_TEEN]
    await kit.run({ checkedItemIds: ['i1'] })
    expect(await teen()).toMatchObject({ connection: 'needs_reconnect', connectionNote: STILL_ASKS })
    await change('acc-teen', { passwordCiphertext: passwordOf(TEEN_PASSWORD), connection: 'not_connected', connectionNote: null, passwordTriedAt: null })
    await kit.run({ checkedItemIds: ['i1'] })
    expect(teenTries().map((a) => a.ok)).toEqual([false, true])
    expect((await teen()).connection).toBe('connected')
  })
})

describe("the sign-ins a run keeps", () => {
  it('are saved again after each item, so a server that stops has lost none that the app renewed', async () => {
    world.social.setMode({ renewSessions: true })
    let worksInItem2: boolean | null = null
    kit.scripts.i1 = [OPEN_TEEN, openPath('/start')]
    // The next entry may be asked for only after the stored sign-in was tried.
    const audit = kit.deps.app as NonNullable<typeof kit.deps.app>
    const decide = audit.decideStep as NonNullable<typeof audit.decideStep>
    kit.deps.app = {
      ...audit,
      decideStep: async (input) => {
        if (input.prompt.item.id === 'i2' && worksInItem2 === null) worksInItem2 = await storedSignInWorks()
        return decide(input)
      },
    }
    await kit.run({ checkedItemIds: ['i1', 'i2'] })
    expect(worksInItem2).toBe(true)
  })

  it('stay as they were when a later item ends signed out', async () => {
    let afterItem1: string | null = null
    kit.scripts.i1 = [OPEN_TEEN]
    kit.scripts.i2 = [OPEN_TEEN, signedOutThen(openPath('/settings'))]
    const setSignIn = kit.appRepo.setSavedSignIn.bind(kit.appRepo)
    vi.spyOn(kit.appRepo, 'setSavedSignIn').mockImplementation(async (id, blob) => {
      afterItem1 = blob
      await setSignIn(id, blob)
    })
    await kit.run({ checkedItemIds: ['i1', 'i2'] })
    expect(afterItem1).not.toBeNull()
    expect(kit.appRepo.setSavedSignIn).toHaveBeenCalledTimes(1)
    expect(await kit.appRepo.getSavedSignIn('acc-teen')).toBe(afterItem1)
  })
})

describe('a run with no account to use', () => {
  it('fails before anything is opened when every account needs reconnecting', async () => {
    for (const id of ['acc-teen', 'acc-adult']) await change(id, { connection: 'needs_reconnect', connectionNote: STILL_ASKS })
    const run = await kit.run({ checkedItemIds: ['i1'] })
    expect(run).toMatchObject({ status: 'failed', error: 'Every test account needs reconnecting. The head auditor can reconnect one, and an auditor can then start the check again.' })
    expect(kit.browserProvider).not.toHaveBeenCalled()
    expect(kit.aiCalls).toEqual([])
    expect(told).toEqual([])
  })

  it('leaves the items not checked once the only account is refused, keeps earlier answers, and says why', async () => {
    await kit.appRepo.deleteTestAccount('acc-adult')
    await change('acc-teen', { passwordCiphertext: passwordOf('Not-The-Password') })
    await kit.seedPagesResult(['i1'])
    kit.scripts.i1 = [OPEN_TEEN]
    const run = await kit.run({ checkedItemIds: ['i1', 'i2'] })
    expect(run).toMatchObject({ status: 'partial', error: 'No test account could be used any more; 2 items not checked', uncheckedItemIds: ['i1', 'i2'] })
    expect(kit.judged).toEqual([])
    expect((await kit.suggestions(run.id)).map((s) => [s.itemId, s.source])).toEqual([['i1', 'pages']])
    expect(told).toEqual([`Teen 15: ${STILL_ASKS}`])
  })

  it('keeps the answers it has when the app signs the only account out later', async () => {
    await kit.appRepo.deleteTestAccount('acc-adult')
    kit.scripts.i1 = [OPEN_TEEN, signedOutThen({ type: 'finish', observations: '', evidenceSteps: [] })]
    kit.scripts.i2 = [OPEN_TEEN]
    const run = await kit.run({ checkedItemIds: ['i1', 'i2', 'i3'] })
    expect(run).toMatchObject({ status: 'partial', error: 'No test account could be used any more; 2 items not checked', uncheckedItemIds: ['i2', 'i3'] })
    expect((await kit.suggestions(run.id)).map((s) => s.itemId)).toEqual(['i1'])
  })
})
