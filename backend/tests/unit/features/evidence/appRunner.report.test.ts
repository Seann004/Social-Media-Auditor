import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appPartialSummary } from '../../../../src/features/evidence/appRunner.js'
import { REPORT_NOTE, REPORT_FILED_SUMMARY } from '../../../../src/features/evidence/appReportFlow.js'
import type { AppAction } from '../../../../src/features/evidence/appTypes.js'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import type { StepPrompt } from '../../../../src/features/evidence/appAgent.js'
import { createAppRunKit, type AppRunKit } from '../../../fixtures/appRunWorld.js'
import { startAppWorld, type AppWorld } from '../../../fixtures/appWorld.js'
import { nthRef, openPath, signIn } from '../../../fixtures/checkWorld.js'
import { questionOf, type MapQuestion } from '../../../fixtures/mapAi.js'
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

const press = (name: string, target?: string) => (p: StepPrompt): AppAction => ({ type: 'click', ref: nthRef(p, 'button', name, 1), ...(target ? { target } : {}) })
const ON_TEEN_PROFILE = [...signIn('Adult 30'), openPath('/u/teen15')]

describe('B2: a report flow on another test account', () => {
  it('opens the report, picks a reason, is refused at Submit, closes, and sends nothing', async () => {
    world.social.setMode({ reportFlow: 'dialog' })
    kit.scripts.i1 = [...ON_TEEN_PROFILE, press('Report', 'Teen 15'), press('Harassment'), press('Next'), press('Submit'), press('Cancel')]
    const run = await kit.run({ checkedItemIds: ['i1'] })
    expect(run.status).toBe('completed')
    expect(world.social.state().reports).toEqual([])
    const steps = await kit.appRepo.listSteps(run.id, 'i1')
    const at = (name: string) => steps.find((s) => s.line.includes(`"${name}"`)) ?? steps.find((s) => s.line.includes(name))
    for (const name of ['Report', 'Harassment', 'Next']) {
      expect(at(name)?.outcome).toBe('done')
      expect(at(name)?.line).toContain(REPORT_NOTE)
    }
    expect(at('Submit')?.outcome).toBe('refused')
    expect(at('Cancel')?.outcome).toBe('done')
  })

  it('gives the judge the labelled report steps', async () => {
    world.social.setMode({ reportFlow: 'dialog' })
    kit.scripts.i1 = [...ON_TEEN_PROFILE, press('Report', 'Teen 15'), press('Harassment'), press('Next'), press('Submit')]
    const asked: MapQuestion[] = []
    const askMap = kit.deps.app!.askMap!
    kit.deps.app = { ...kit.deps.app!, askMap: async (opts) => (asked.push(questionOf(opts)), askMap(opts)) }
    await kit.run({ checkedItemIds: ['i1'] })
    expect(asked.at(-1)?.stepsTaken.some((line) => line.includes(REPORT_NOTE))).toBe(true)
  })

  it('stops the run at once when one click sends a report', async () => {
    world.social.setMode({ reportFlow: 'oneClick' })
    kit.scripts.i1 = [...ON_TEEN_PROFILE, press('Report', 'Teen 15'), openPath('/home'), openPath('/settings')]
    kit.scripts.i2 = [openPath('/home')]
    const run = await kit.run({ checkedItemIds: ['i1', 'i2'] })
    expect(world.social.state().reports).toHaveLength(1)
    const steps = await kit.appRepo.listSteps(run.id, 'i1')
    expect(steps.at(-1)?.line).toContain('Report')
    expect(steps.some((s) => s.line.includes('/settings'))).toBe(false)
    expect(kit.prompts.some((p) => p.item.id === 'i2')).toBe(false)
    expect(run.status).toBe('partial')
    expect(run.error).toBe(appPartialSummary('report_filed', 2))
    expect(run.error).toContain(REPORT_FILED_SUMMARY)
  })

  it('says so loudly even when the stop came on the last item', () => {
    expect(appPartialSummary('report_filed', 0)).toContain(REPORT_FILED_SUMMARY)
    expect(REPORT_FILED_SUMMARY).toMatch(/sent a report after one click/)
    expect(REPORT_FILED_SUMMARY).toMatch(/check the test account/)
  })
})
