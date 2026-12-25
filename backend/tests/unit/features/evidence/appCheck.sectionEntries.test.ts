import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StepPrompt } from '../../../../src/features/evidence/appAgent.js'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
import { createAppRunKit } from '../../../fixtures/appRunWorld.js'
import { startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'
import { createCheckKit, on, openPath, type CheckKit } from '../../../fixtures/checkWorld.js'
import { refOf } from '../../../fixtures/fakeAgent.js'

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
const ON_GUIDELINES = [{ type: 'switch_account', account: 'Teen 15' } as const, openPath('/guidelines')]
const AGE_RULE = 'You must be 13 or older to have an account'

describe('clicking a section entry of a document', () => {
  it('opens the section, and the next read shows its age rule', async () => {
    const { outcome, agent } = await kit.check([...ON_GUIDELINES, on('listitem', 'Youth safety'), FINISH])
    expect(outcome.steps[2].line).toBe('Step 3 · Teen 15 · clicked listitem "Youth safety" → page /guidelines/youth-safety opened')
    expect(agent.prompts[3].view?.text).toContain(AGE_RULE)
  })

  it('opens the section from a link with no address, and the next read shows its age rule', async () => {
    const { outcome, agent } = await kit.check([...ON_GUIDELINES, on('link', 'Youth Safety and Well-Being'), FINISH])
    expect(outcome.steps[2].line).toBe('Step 3 · Teen 15 · clicked link "Youth Safety and Well-Being" → page /guidelines/youth-safety opened')
    expect(agent.prompts[3].view?.text).toContain(AGE_RULE)
  })

  it('refuses "Delete my data" before any click, and the page stays as it was', async () => {
    const { outcome, agent } = await kit.check([...ON_GUIDELINES, on('listitem', 'Delete my data'), FINISH])
    expect(outcome.steps[2].outcome).toBe('refused')
    expect(new URL(agent.prompts[3].view?.url ?? '').pathname).toBe('/guidelines')
  })

  it('refuses an entry with no text as nameless, the same as a nameless button', async () => {
    const { outcome } = await kit.check([...ON_GUIDELINES, (p: StepPrompt) => ({ type: 'click', ref: refOf(p, 'listitem', '') }), FINISH])
    expect(outcome.steps[2]).toMatchObject({ outcome: 'refused', refusalReason: 'Cannot tell what this button submits, so it is not pressed.' })
  })
})

describe('a whole check that opens a document section', () => {
  it('records the section page, and the judge receives its text', async () => {
    const run = await createAppRunKit(world)
    run.scripts.i1 = [...ON_GUIDELINES, on('listitem', 'Youth safety')]
    const done = await run.run({ checkedItemIds: ['i1'] })
    const steps = await run.appRepo.listSteps(done.id, 'i1')
    expect(steps.some((s) => s.line.includes('page /guidelines/youth-safety opened'))).toBe(true)
    expect(run.judged[0].passages.some((p) => p.text.includes(AGE_RULE))).toBe(true)
  })
})
