import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { auditStateOf } from '../../../../src/features/evidence/appAuditPlan.js'
import { closeBrowser } from '../../../../src/features/evidence/browser.js'
import { resetLiveRuns } from '../../../../src/features/evidence/liveRun.js'
import { createAuditWorld, FAMILY, POSTS, WORDS, type AuditWorld, type AuditWorldOptions } from '../../../fixtures/auditWorld.js'
import { PROJECT_ID } from '../../../fixtures/appWorld.js'
import { TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'

/** An audit of a whole checklist suggests. Only an auditor answers. */
vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 8 })

let w: AuditWorld
const begin = async (options?: AuditWorldOptions): Promise<AuditWorld> => {
  w = await createAuditWorld(options)
  return w
}

afterEach(async () => {
  resetLiveRuns()
  await w?.close()
  vi.restoreAllMocks()
})

afterAll(async () => {
  await closeBrowser()
})

describe('an audit of a whole checklist', () => {
  it.each([
    ['from the saved screens', { items: [POSTS, WORDS] }, { posts: 'yes', words: 'yes' }],
    ['by looking in the app', { items: [FAMILY], saved: [POSTS] }, { family: 'yes' }],
  ])('stores the answers it proved %s as suggestions, and answers no item', async (_how, options, suggested) => {
    const { kit } = await begin(options)
    const applyAnswer = vi.spyOn(kit.audit, 'applyAnswer')
    const run = await w.newAudit()
    const done = await w.finish(run)
    expect(done.status).toBe('completed')
    expect(await w.answers(run)).toEqual(suggested)
    expect(applyAnswer).not.toHaveBeenCalled()
    expect(await kit.audit.listAnswers(PROJECT_ID)).toEqual([])
    expect(await kit.repo.listDecisions(PROJECT_ID)).toEqual([])
    expect(auditStateOf(done).filled).toBe(0)
  })
})
