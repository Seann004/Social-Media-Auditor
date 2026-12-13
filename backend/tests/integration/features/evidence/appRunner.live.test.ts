import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppAction } from '../../../../src/features/evidence/appTypes.js'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { liveRunOf, resetLiveRuns } from '../../../../src/features/evidence/liveRun.js'
import type { EvidenceRun } from '../../../../src/features/evidence/types.js'
import { createAppRunKit, type AppRunKit } from '../../../fixtures/appRunWorld.js'
import { startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'
import { openPath, signIn } from '../../../fixtures/checkWorld.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'

/** A website run registers with the live view while it runs, so anyone on the project can watch it and clear a check. */
vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 3 })

const OPEN_ADULT: AppAction = { type: 'switch_account', account: 'Adult 30' }

let world: AppWorld
let kit: AppRunKit
let runIds: string[]

beforeEach(async () => {
  world = await startAppWorld()
  kit = await createAppRunKit(world)
  runIds = []
  const create = kit.repo.createRun.bind(kit.repo)
  vi.spyOn(kit.repo, 'createRun').mockImplementation(async (input) => {
    const run = await create(input)
    runIds.push(run.id)
    return run
  })
})

afterEach(async () => {
  resetLiveRuns()
  await world.close()
  vi.restoreAllMocks()
})

afterAll(async () => {
  await closeBrowser()
})

function waitLonger(maxMs: number): void {
  kit.deps.app = { ...(kit.deps.app as NonNullable<typeof kit.deps.app>), blockWait: { maxMs, pollMs: 100, where: 'live_view' } }
}

/** Starts the run and resolves once it is registered and waiting at a check. */
async function untilWaiting(running: Promise<EvidenceRun>): Promise<string> {
  await expect.poll(() => (runIds[0] ? liveRunOf(runIds[0])?.wait : undefined), { timeout: TEST_TIMEOUT_MS }).toBeTruthy()
  void running
  return runIds[0]
}

describe('a website run and the live view', () => {
  it('shows the run waiting at a check, on the page of the account the AI switched to, and forgets it afterwards', async () => {
    waitLonger(3_000)
    kit.scripts.i1 = [OPEN_ADULT, ...signIn('Teen 15'), openPath('/checking-forever')]
    const running = kit.run({ checkedItemIds: ['i1'] })
    const runId = await untilWaiting(running)
    const live = liveRunOf(runId)!
    expect(live.wait?.reason).toMatch(/human|browser|check/i)
    expect(live.session()?.page()?.url()).toContain('/checking-forever')
    const picture = await live.session()?.livePicture()
    expect(picture?.jpeg.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]))
    const run = await running
    expect(run.status).toBe('completed')
    expect(liveRunOf(runId)).toBeNull()
  })

  it('a run stopped while it waits is removed from the live view', async () => {
    waitLonger(60_000)
    kit.deps.runTimeoutMs = 20_000
    kit.scripts.i1 = [...signIn('Teen 15'), openPath('/checking-forever')]
    const running = kit.run({ checkedItemIds: ['i1'] })
    const runId = await untilWaiting(running)
    await running
    expect(liveRunOf(runId)).toBeNull()
  })

  it('a run that meets no check is registered while it runs and never waits', async () => {
    const seen: Array<boolean> = []
    kit.scripts.i1 = [
      ...signIn('Teen 15'),
      () => {
        const live = runIds[0] ? liveRunOf(runIds[0]) : null
        seen.push(live !== null && live.wait === null)
        return openPath('/settings')
      },
    ]
    await kit.run({ checkedItemIds: ['i1'] })
    expect(seen).toEqual([true])
    expect(liveRunOf(runIds[0])).toBeNull()
  })
})
