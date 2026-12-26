import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openSignIn } from '../../../../src/features/evidence/appSignIn.js'
import type { AppAction } from '../../../../src/features/evidence/appTypes.js'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { createAppRunKit, type AppRunKit } from '../../../fixtures/appRunWorld.js'
import { PROJECT_ID, startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'

/** An app run hands each account's saved sign-in to its sessions, so it is kept, sealed, for the next run. */
vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 3 })

let world: AppWorld
let kit: AppRunKit

beforeEach(async () => {
  world = await startAppWorld()
  kit = await createAppRunKit(world)
  kit.deps.app = { ...(kit.deps.app as NonNullable<typeof kit.deps.app>), autoSignIn: true }
})

afterEach(async () => {
  await world.close()
  vi.restoreAllMocks()
})

afterAll(async () => {
  await closeBrowser()
})

const OPEN_TEEN: AppAction = { type: 'switch_account', account: 'Teen 15' }

describe('saved sign-in across app runs', () => {
  it("keeps the signed-in account's sign-in, sealed for that account and project", async () => {
    kit.scripts.i1 = [OPEN_TEEN]
    const run = await kit.run({ checkedItemIds: ['i1'] })
    expect(run.status).toBe('completed')
    const blob = await kit.appRepo.getSavedSignIn(world.teen.id)
    expect(blob).not.toBeNull()
    const signIn = openSignIn(blob as string, world.secretKey, PROJECT_ID, world.teen.id)
    expect(signIn?.cookies.map((c) => c.name)).toContain('sid')
    // Sealed for the teen only: the adult's key label cannot open it.
    expect(openSignIn(blob as string, world.secretKey, PROJECT_ID, world.adult.id)).toBeNull()
  })

  it('saves nothing for an account the run never opened', async () => {
    kit.scripts.i1 = [OPEN_TEEN]
    await kit.run({ checkedItemIds: ['i1'] })
    expect(await kit.appRepo.getSavedSignIn(world.adult.id)).toBeNull()
  })
})
