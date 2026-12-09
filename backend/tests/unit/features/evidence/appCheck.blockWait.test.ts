import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
import { startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'
import { createCheckKit, type CheckKit } from '../../../fixtures/checkWorld.js'

/**
 * In own-Chrome mode a bot check ("Just a moment...") is waited out: it may clear by itself, or the
 * auditor may solve it in the window. The AI never solves it. Without the wait, the check stops at once, as before.
 */
vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 3 })

let world: AppWorld
let kit: CheckKit

const kitAt = (path: string) => createCheckKit(world, [world.teen, world.adult], { ...world.app, appUrl: `${world.social.url}${path}` })

beforeEach(async () => {
  world = await startAppWorld()
})

afterEach(async () => {
  await kit.pool.closeAll()
  await world.close()
})

afterAll(async () => {
  await closeBrowser()
})

const SWITCH = { type: 'switch_account', account: 'Teen 15' } as const
const FINISH = { type: 'finish', observations: 'Seen.', evidenceSteps: [] } as const
const WAIT = { blockWait: { maxMs: 8_000, pollMs: 100 } }

describe('runCheck: waiting at a bot check', () => {
  it('waits for a check that clears, records it, and the AI carries on with the page', async () => {
    kit = kitAt('/checking')
    const { outcome, agent } = await kit.check([SWITCH, FINISH, FINISH, FINISH], {}, WAIT)

    expect(outcome.stoppedBy).toBeNull()
    expect(outcome.steps.some((s) => s.outcome === 'blocked')).toBe(false)
    expect(outcome.steps.map((s) => s.line).join('\n')).toContain('A bot check showed; it cleared')
    expect(agent.prompts[1]?.view?.title).toBe('Feed')
  })

  it('stops as blocked when the check never clears within the wait', async () => {
    kit = kitAt('/checking-forever')
    const started = Date.now()
    const { outcome } = await kit.check([SWITCH, FINISH, FINISH], {}, { blockWait: { maxMs: 500, pollMs: 100 } })

    expect(outcome.stoppedBy).not.toBeNull()
    expect(outcome.steps.at(-1)?.outcome).toBe('blocked')
    expect(Date.now() - started).toBeGreaterThanOrEqual(500)
  })

  it('stops at once, as before, when waiting is not switched on', async () => {
    kit = kitAt('/checking')
    const { outcome } = await kit.check([SWITCH, FINISH, FINISH], {})

    expect(outcome.stoppedBy).not.toBeNull()
    expect(outcome.steps.at(-1)?.outcome).toBe('blocked')
  })

  it('at a verification step, records that it waits for you, then that it cleared, and the AI carries on with the next page', async () => {
    kit = kitAt('/verify')
    const logged = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { outcome, agent } = await kit.check([SWITCH, FINISH, FINISH, FINISH], {}, WAIT)

    const lines = outcome.steps.map((s) => s.line)
    const waiting = lines.findIndex((l) => /waiting for you/i.test(l))
    expect(waiting).toBeGreaterThanOrEqual(0)
    expect(lines[waiting]).toMatch(/verify it is you/i)
    expect(lines[waiting]).toMatch(/audit Chrome window/i)
    expect(lines.findIndex((l) => l.includes('it cleared'))).toBeGreaterThan(waiting)
    expect(outcome.stoppedBy).toBeNull()
    expect(agent.prompts[1]?.view?.title).toBe('Feed')
    expect(logged.mock.calls.filter((c) => /waiting for you/i.test(String(c[0])))).toHaveLength(1)
    logged.mockRestore()
  })

  it('at a verification step nobody completes, stops as blocked once the wait runs out, with no AI step in between', async () => {
    kit = kitAt('/verify-forever')
    const { outcome, agent } = await kit.check([SWITCH, FINISH, FINISH], {}, { blockWait: { maxMs: 500, pollMs: 100 } })

    expect(outcome.stoppedBy).not.toBeNull()
    expect(outcome.steps.at(-1)?.outcome).toBe('blocked')
    expect(outcome.steps.some((s) => /waiting for you/i.test(s.line))).toBe(true)
    expect(agent.prompts).toHaveLength(1)
  })

  it('at a verification step outside own-Chrome mode, stops at once with no waiting step', async () => {
    kit = kitAt('/verify-forever')
    const { outcome } = await kit.check([SWITCH, FINISH, FINISH], {})

    expect(outcome.steps.at(-1)?.outcome).toBe('blocked')
    expect(outcome.steps.some((s) => /waiting for you/i.test(s.line))).toBe(false)
  })

  it('ends the wait at once when the run is stopped', async () => {
    kit = kitAt('/checking-forever')
    const stop = new AbortController()
    setTimeout(() => stop.abort(), 2_500)
    const started = Date.now()
    const { outcome } = await kit.check([SWITCH, FINISH, FINISH], { signal: stop.signal }, { blockWait: { maxMs: 60_000, pollMs: 100 } })

    expect(outcome.stop).toBe('timeout')
    expect(Date.now() - started).toBeLessThan(15_000)
  })
})
