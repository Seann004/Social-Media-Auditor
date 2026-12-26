import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { createAppRunKit, type AppRunKit } from '../../../fixtures/appRunWorld.js'
import { startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'
import { openPath, signIn } from '../../../fixtures/checkWorld.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'

/** While on, every page read fails, as a page that never loads on a slow server. */
const failReads = vi.hoisted(() => ({ on: false }))

vi.mock('../../../../src/features/evidence/appRead.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../../src/features/evidence/appRead.js')>()
  return {
    ...original,
    readAppView: (...args: Parameters<typeof original.readAppView>) =>
      failReads.on ? Promise.reject(new Error('page did not load')) : original.readAppView(...args),
  }
})

vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 3 })

let world: AppWorld
let kit: AppRunKit

beforeEach(async () => {
  failReads.on = false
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

describe('an account whose pages cannot be read, across the items of one run', () => {
  it('once set aside in item 1, item 2 is refused a switch to it and opens nothing for it', async () => {
    kit.scripts.i1 = [
      ...signIn('Teen 15'),
      () => {
        failReads.on = true
        return openPath('/settings')
      },
    ]
    kit.scripts.i2 = [
      () => {
        failReads.on = false
        return { type: 'switch_account', account: 'Teen 15' }
      },
    ]
    const run = await kit.run({ checkedItemIds: ['i1', 'i2'] })
    const first = await kit.appRepo.listSteps(run.id, 'i1')
    expect(first.some((s) => s.line.includes("Teen 15 can't be used in this run: its pages could not be loaded on this server"))).toBe(true)
    const second = await kit.appRepo.listSteps(run.id, 'i2')
    expect(second[0]).toMatchObject({ outcome: 'refused', refusalReason: "Teen 15 can't be used in this run: its pages could not be loaded on this server" })
    expect(world.social.state().loginAttempts).toHaveLength(1)
  })
})
