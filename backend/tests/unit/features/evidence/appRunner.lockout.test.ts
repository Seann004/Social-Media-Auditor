import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { createAppRunKit, type AppRunKit } from '../../../fixtures/appRunWorld.js'
import { startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'
import { signIn } from '../../../fixtures/checkWorld.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'

vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 3 })

let world: AppWorld
let kit: AppRunKit

beforeEach(async () => {
  world = await startAppWorld()
  kit = await createAppRunKit(world)
})
afterEach(async () => {
  await world.close()
  vi.restoreAllMocks()
})
afterAll(async () => {
  await closeBrowser()
})

describe('an account the app locked out of sign-in, across the items of one run', () => {
  it('once marked unusable in item 1, item 2 makes no sign-in attempt for it', async () => {
    world.social.setMode({ lockout: { handles: ['teen15'], message: 'Maximum number of attempts reached. Try again later.' } })
    kit.scripts.i1 = signIn('Teen 15')
    kit.scripts.i2 = signIn('Teen 15')
    const run = await kit.run({ checkedItemIds: ['i1', 'i2'] })
    expect(world.social.state().loginAttempts).toHaveLength(1)
    const second = await kit.appRepo.listSteps(run.id, 'i2')
    expect(second.some((s) => s.outcome === 'refused' && (s.refusalReason ?? '').includes('too many sign-in attempts'))).toBe(true)
  })

  it('needs a person from then on: the next run makes no attempt either, although the app would take the password again', async () => {
    world.social.setMode({ lockout: { handles: ['teen15'], message: 'Maximum number of attempts reached. Try again later.' } })
    kit.scripts.i1 = signIn('Teen 15')
    await kit.run({ checkedItemIds: ['i1'] })
    expect(await kit.appRepo.getTestAccount('acc-teen')).toMatchObject({ connection: 'needs_reconnect', connectionNote: 'The app says there were too many sign-in attempts.' })
    world.social.setMode({ lockout: null })
    kit.scripts.i1 = [{ type: 'switch_account', account: 'Teen 15' }]
    await kit.run({ checkedItemIds: ['i1'] })
    expect(world.social.state().loginAttempts).toHaveLength(1)
  })
})
