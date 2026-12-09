import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssessItem } from '../../../../src/features/evidence/assess.js'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { APP_MAX_STEPS_PER_CHECK, APP_MAX_STEPS_WIDE_CHECK } from '../../../../src/features/evidence/config.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
import { startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'
import { createCheckKit, ITEM, type CheckKit } from '../../../fixtures/checkWorld.js'

vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 3 })

let world: AppWorld
let kit: CheckKit

beforeEach(async () => {
  world = await startAppWorld()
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
const MESSAGING: AssessItem = { ...ITEM, id: 'item-msg', name: null, text: 'Can an adult send a message to a teen?' }
const NOTE = 'needs an adult test account'

describe('runCheck: the item’s search plan', () => {
  it('a between-people item really gets 25 steps, and the AI is told where to look first', async () => {
    kit = createCheckKit(world)
    const { agent } = await kit.check([FINISH], { item: MESSAGING })
    expect(agent.prompts[0]?.stepsLeft).toBe(APP_MAX_STEPS_WIDE_CHECK)
    expect(agent.prompts[0]?.lookFirst).toContain('Message')
  })

  it('a default item keeps the usual 15 steps', async () => {
    kit = createCheckKit(world)
    const { agent } = await kit.check([FINISH])
    expect(agent.prompts[0]?.stepsLeft).toBe(APP_MAX_STEPS_PER_CHECK)
  })

  it('a set step limit still wins over the plan', async () => {
    kit = createCheckKit(world)
    const { agent } = await kit.check([FINISH], { item: MESSAGING }, { maxSteps: 4 })
    expect(agent.prompts[0]?.stepsLeft).toBe(4)
  })

  it('with only a teen account, the missing adult account is noted once, costs no step, and the check still runs', async () => {
    kit = createCheckKit(world, [world.teen])
    const { agent, outcome } = await kit.check([FINISH], { item: MESSAGING, accounts: kit.safety.accounts })
    const notes = outcome.steps.filter((s) => s.line.includes(NOTE))
    expect(notes).toHaveLength(1)
    expect(outcome.steps[0]?.line).toContain(NOTE)
    expect(agent.prompts.length).toBeGreaterThan(0)
    expect(agent.prompts[0]?.stepsLeft).toBe(APP_MAX_STEPS_WIDE_CHECK)
  })

  it('with an adult account there is no note', async () => {
    kit = createCheckKit(world)
    const { outcome } = await kit.check([FINISH], { item: MESSAGING })
    expect(outcome.steps.some((s) => s.line.includes(NOTE))).toBe(false)
  })
})
