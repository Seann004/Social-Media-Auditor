/** Reading the help pages an app links to, with no AI: the fake help site in a real browser, in-memory storage made per test. */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readHelpPages } from '../../../../src/features/evidence/appHelpPages.js'
import type { HelpLink } from '../../../../src/features/evidence/appHelpLinks.js'
import type { AssessItem } from '../../../../src/features/evidence/assess.js'
import { closeBrowser, getBrowser } from '../../../../src/features/evidence/browser.js'
import { createMemoryRepository } from '../../../../src/features/evidence/memoryRepository.js'
import type { ResolvedDeps, RunCtx } from '../../../../src/features/evidence/runnerShared.js'
import { createUrlGuard } from '../../../../src/features/evidence/urlGuard.js'
import { HELP_TEEN_TEXT, startHelpSite, type HelpSite, type HelpSiteOptions } from '../../../fixtures/helpSite.js'
import { quietLogUnlessTestFails, TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
import { fakeAudit } from '../../../fixtures/runnerWorld.js'

vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 3 })

const TEEN_ITEM: AssessItem = { id: 'i1', guidelineId: 'g', category: 'Privacy', name: null, text: 'Are teen accounts private by default?', helpText: null }

let help: HelpSite
let repo: ReturnType<typeof createMemoryRepository>

async function setUp(opts: HelpSiteOptions = {}, allowed = true): Promise<RunCtx> {
  quietLogUnlessTestFails()
  help = await startHelpSite(opts)
  repo = createMemoryRepository()
  const run = await repo.createRun({ projectId: 'p1', startedBy: null, scope: 'all', source: 'app' })
  const deps: ResolvedDeps = {
    repo,
    screenshots: repo,
    audit: fakeAudit([TEEN_ITEM]),
    guard: createUrlGuard({ allowedPrivateHosts: allowed ? [help.host] : [] }),
    apiKey: 'gsk_test_key',
    model: 'test-model',
    browserProvider: getBrowser,
    capture: async () => undefined,
    highlights: async () => new Map(),
    assessBatch: async () => ({ results: [], missingItemIds: [], tokensUsed: 0 }),
    retryDelaysMs: [0],
    app: null,
    code: null,
  }
  return { run, deps, signal: new AbortController().signal, robots: null, browser: getBrowser }
}

const front = (): HelpLink[] => [{ name: 'Help Center', url: `${help.url}/` }]
const okPaths = async (ctx: RunCtx) =>
  (await repo.listPages(ctx.run.id)).filter((p) => p.accessStatus === 'ok').map((p) => new URL(p.url).pathname)

afterEach(async () => {
  await help.close()
})

afterAll(async () => {
  await closeBrowser()
})

describe('readHelpPages', () => {
  it('reads the help front page and the deeper pages whose address matches the items, and stores them with the run', async () => {
    const ctx = await setUp()
    const result = await readHelpPages(ctx, { links: front(), items: [TEEN_ITEM], alreadyRead: new Set(), pagesLeft: 15 })
    expect((await okPaths(ctx)).sort()).toEqual(['/', '/teen-accounts'])
    expect(help.requests()).not.toContain('/careers')
    const passages = await repo.listPassagesOfPages((await repo.listPages(ctx.run.id)).map((p) => p.id))
    expect(passages.some((p) => p.text.includes(HELP_TEEN_TEXT))).toBe(true)
    expect(result.started).toEqual([`${help.url}/`])
    expect(result.pages.map((p) => p.title)).toEqual(['Help Center', 'Accounts for teens'])
  })

  it('never follows a link to another site', async () => {
    const ctx = await setUp()
    await readHelpPages(ctx, { links: front(), items: [TEEN_ITEM], alreadyRead: new Set(), pagesLeft: 15 })
    expect((await repo.listPages(ctx.run.id)).some((p) => p.url.includes('elsewhere.invalid'))).toBe(false)
  })

  it('reads nothing already read in this run', async () => {
    const ctx = await setUp()
    const result = await readHelpPages(ctx, { links: front(), items: [TEEN_ITEM], alreadyRead: new Set([`${help.url}/`]), pagesLeft: 15 })
    expect(result.started).toEqual([])
    expect(help.requests()).toEqual([])
  })

  it('keeps to the page limit', async () => {
    const ctx = await setUp({ topics: 30 })
    await readHelpPages(ctx, { links: front(), items: [TEEN_ITEM], alreadyRead: new Set(), pagesLeft: 15 })
    expect((await repo.listPages(ctx.run.id)).length).toBeLessThanOrEqual(15)
  })

  it('reads nothing the URL guard refuses', async () => {
    const ctx = await setUp({}, false)
    await readHelpPages(ctx, { links: front(), items: [TEEN_ITEM], alreadyRead: new Set(), pagesLeft: 15 })
    expect(help.requests().filter((p) => p !== '/robots.txt')).toEqual([])
    expect(await okPaths(ctx)).toEqual([])
  })

  it('reads no page robots.txt disallows', async () => {
    const ctx = await setUp({ disallow: ['/teen-accounts'] })
    await readHelpPages(ctx, { links: front(), items: [TEEN_ITEM], alreadyRead: new Set(), pagesLeft: 15 })
    expect(help.requests()).not.toContain('/teen-accounts')
  })

  it('a help site that does not answer gives no pages and does not throw', async () => {
    const ctx = await setUp({ down: true })
    const result = await readHelpPages(ctx, { links: front(), items: [TEEN_ITEM], alreadyRead: new Set(), pagesLeft: 15 })
    expect(result.pages).toEqual([])
    expect(await okPaths(ctx)).toEqual([])
  })
})
