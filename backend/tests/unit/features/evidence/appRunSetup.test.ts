import { describe, expect, it } from 'vitest'
import { withNobodyWaiting, type CheckSetup } from '../../../../src/features/evidence/appRunSetup.js'
import type { CheckDeps } from '../../../../src/features/evidence/appCheck.js'

type BlockWait = CheckDeps['blockWait']

const setupWith = (blockWait: BlockWait): CheckSetup => ({ checkDeps: { blockWait } }) as unknown as CheckSetup

describe('withNobodyWaiting', () => {
  const waitOf = (blockWait: BlockWait): BlockWait => withNobodyWaiting(setupWith(blockWait)).checkDeps.blockWait

  it('waits for no person at a bot check, only 15 seconds for one that clears by itself', () => {
    expect(waitOf({ maxMs: 300_000, pollMs: 2_000, where: 'live_view' })).toEqual({ maxMs: 15_000, pollMs: 2_000, where: 'nobody' })
  })

  it('keeps a shorter wait', () => {
    expect(waitOf({ maxMs: 400, pollMs: 100, where: 'own_chrome' })).toEqual({ maxMs: 400, pollMs: 100, where: 'nobody' })
  })

  it('waits for nothing where nothing was to be waited for, and leaves the set-up it was given as it is', () => {
    expect(waitOf(undefined)).toBeUndefined()
    const setup = setupWith({ maxMs: 300_000, pollMs: 2_000, where: 'live_view' })
    withNobodyWaiting(setup)
    expect(setup.checkDeps.blockWait).toEqual({ maxMs: 300_000, pollMs: 2_000, where: 'live_view' })
  })
})
