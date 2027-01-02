import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryAppRepository } from '../../../../src/features/evidence/memoryAppRepository.js'
import { makeWorld, P1, USERS, type World } from '../../../../src/features/evidence/routesTestKit.js'
import type { RunSource } from '../../../../src/features/evidence/types.js'

/** Each quote of an app answer says whether it was read on the app's screen, a help page or a policy page. */
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => vi.restoreAllMocks())

const SCREEN = 'https://app.test/settings/privacy'
const HELP = 'https://help.app.test/articles/teen-accounts'
const POLICY = 'https://app.test/legal/terms-of-use'
const POLICY_IN_APP = 'https://app.test/legal/page/privacy-policy/en'

async function answered(world: World, source: RunSource, urls: string[]) {
  const run = await world.repo.createRun({ projectId: P1, startedBy: USERS.auditor.userId, scope: 'all', source, checkedItemIds: ['item-1'] })
  const quotes = []
  for (const url of urls) {
    const page = await world.repo.addPage(run.id, { url, finalUrl: null, httpStatus: 200, accessStatus: 'ok', accessDetail: null, title: 'T', text: 'words', accessibilitySnapshot: null, screenshotPath: null, contentHash: 'h' })
    if (url === SCREEN || url === POLICY_IN_APP) {
      await world.appRepo.addStep({ runId: run.id, itemId: null, position: 1, accountId: null, accountLabel: 'Teen 15', action: { type: 'back' }, line: 'Step 1', outcome: 'done', refusalReason: null, pageId: page.id })
    }
    quotes.push({ passageId: null, pageId: page.id, quoteText: 'words', verified: true, highlightScreenshotPath: null })
  }
  quotes.push({ passageId: null, pageId: null, quoteText: 'gone', verified: false, highlightScreenshotPath: null })
  await world.repo.addSuggestion({ runId: run.id, projectId: P1, itemId: 'item-1', suggestedResult: 'yes', reason: 'r', confidence: 'high', flags: [], passageIdsSent: [], source, quotes })
  await world.repo.updateRun(run.id, { status: 'completed' })
}

async function sources(world: World): Promise<(string | null)[]> {
  const res = await request(world.app).get(`/api/projects/${P1}/ai-suggestions`).set(world.auth(USERS.auditor))
  expect(res.status).toBe(200)
  return res.body.suggestions[0].quotes.map((q: { source: string | null }) => q.source)
}

describe('where a quote was found', () => {
  it('names the app screen, the help page and the policy page, and nothing for a page that is gone', async () => {
    const world = makeWorld()
    await answered(world, 'app', [SCREEN, HELP, POLICY])
    expect(await sources(world)).toEqual(['screen', 'help', 'policy', null])
  })

  it('calls a policy page a policy page, also when it was opened in the app', async () => {
    const world = makeWorld()
    await answered(world, 'app', [POLICY_IN_APP, SCREEN])
    expect(await sources(world)).toEqual(['policy', 'screen', null])
  })

  it('says nothing for an answer from public pages', async () => {
    const world = makeWorld()
    await answered(world, 'web', [HELP])
    expect(await sources(world)).toEqual([null, null])
  })

  it('still lists the answers, without the source, when the steps cannot be read', async () => {
    const appRepo = { ...createMemoryAppRepository(), screenPageIds: () => Promise.reject(new Error('down')) }
    const world = makeWorld({ appRepo })
    await answered(world, 'app', [HELP])
    expect(await sources(world)).toEqual([null, null])
  })
})
