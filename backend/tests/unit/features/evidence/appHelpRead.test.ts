/** Reading the help pages an app links to, with no AI: the fake help site in a real browser, in-memory storage made per test. */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readHelpPages, sameHelpSite } from '../../../../src/features/evidence/appHelpPages.js'
import type { HelpLink } from '../../../../src/features/evidence/appHelpLinks.js'
import type { AssessItem } from '../../../../src/features/evidence/assess.js'
import { closeBrowser, getBrowser } from '../../../../src/features/evidence/browser.js'
import { createMemoryRepository } from '../../../../src/features/evidence/memoryRepository.js'
import type { ResolvedDeps, RunCtx } from '../../../../src/features/evidence/runnerShared.js'
import { createUrlGuard } from '../../../../src/features/evidence/urlGuard.js'
import { HELP_BLOCK_TEXT, HELP_TEEN_TEXT, startHelpSite, type HelpSite, type HelpSiteOptions } from '../../../fixtures/helpSite.js'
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
  await help?.close()
  help = undefined as unknown as HelpSite
})

afterAll(async () => {
  await closeBrowser()
})

describe('readHelpPages', () => {
  it('reads the help front page and the deeper pages whose words fit the items, best first, and stores them with the run', async () => {
    const ctx = await setUp()
    const result = await readHelpPages(ctx, { links: front(), items: [TEEN_ITEM], alreadyRead: new Set(), pagesLeft: 15 })
    // "Accounts for teens" fits the item best; "Report a post" is a safety hub page, read after it.
    expect((await okPaths(ctx)).sort()).toEqual(['/', '/reporting', '/teen-accounts'])
    expect(help.requests()).not.toContain('/careers')
    const passages = await repo.listPassagesOfPages((await repo.listPages(ctx.run.id)).map((p) => p.id))
    expect(passages.some((p) => p.text.includes(HELP_TEEN_TEXT))).toBe(true)
    expect(result.started).toEqual([`${help.url}/`])
    expect(result.pages.map((p) => p.title).sort()).toEqual(['Accounts for teens', 'Help Center', 'Report a post'])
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

describe('readHelpPages, a help center with numeric addresses', () => {
  const BLOCK_ITEM: AssessItem = {
    id: 'i2', guidelineId: 'g', category: 'Safety', name: null,
    text: 'Does the platform explain in plain language what happens when a user blocks someone, including whether the blocked user is notified?',
    helpText: null,
  }

  it('finds the page on an item by the words of its link, two clicks from the front page', async () => {
    const ctx = await setUp({ numeric: true })
    await readHelpPages(ctx, { links: front(), items: [BLOCK_ITEM], alreadyRead: new Set(), pagesLeft: 15 })
    const pages = await repo.listPages(ctx.run.id)
    expect(pages.some((p) => p.text.includes(HELP_BLOCK_TEXT))).toBe(true)
  })

  it('does not read pages whose links share no words with the items', async () => {
    const ctx = await setUp({ numeric: true })
    await readHelpPages(ctx, { links: front(), items: [BLOCK_ITEM], alreadyRead: new Set(), pagesLeft: 15 })
    const paths = await okPaths(ctx)
    expect(paths).not.toContain('/answer/66666')
    expect(paths).not.toContain('/answer/55555')
    expect(paths).not.toContain('/careers')
  })

  it('gives each item its own best page before general ones, so a small page limit still reaches both', async () => {
    const ctx = await setUp({ numeric: true })
    await readHelpPages(ctx, { links: front(), items: [TEEN_ITEM, BLOCK_ITEM], alreadyRead: new Set(), pagesLeft: 6 })
    const paths = await okPaths(ctx)
    expect(paths).toContain('/teen-accounts')
    expect(paths).toContain('/answer/48213')
  })

  it("also starts from the app's own start page, whose links lead to the official centres", async () => {
    const ctx = await setUp({ numeric: true })
    await readHelpPages(ctx, { links: [], appUrl: `${help.url}/`, items: [BLOCK_ITEM], alreadyRead: new Set(), pagesLeft: 15 })
    const pages = await repo.listPages(ctx.run.id)
    expect(pages.some((p) => p.text.includes(HELP_BLOCK_TEXT))).toBe(true)
  })

  it("from the app's start page follows only short help-like links, not long post links or words found only in an address", async () => {
    const ctx = await setUp({ numeric: true, startPosts: true })
    await readHelpPages(ctx, { links: [], appUrl: `${help.url}/`, items: [BLOCK_ITEM], alreadyRead: new Set(), pagesLeft: 15 })
    const paths = await okPaths(ctx)
    expect(paths.some((p) => p.startsWith('/post/'))).toBe(false)
    expect(paths).toContain('/answer/48213')
  })

  it('gives back every page it read, so a later item in the run reads none of them again', async () => {
    const ctx = await setUp({ numeric: true })
    const first = await readHelpPages(ctx, { links: front(), items: [BLOCK_ITEM], alreadyRead: new Set(), pagesLeft: 15 })
    expect(first.read).toEqual(expect.arrayContaining([`${help.url}/`, `${help.url}/answer/48213`]))
    const before = (await repo.listPages(ctx.run.id)).length
    await readHelpPages(ctx, { links: [...front(), { name: 'Staying safe', url: `${help.url}/topic/7731` }], items: [BLOCK_ITEM], alreadyRead: new Set(first.read), pagesLeft: 15 })
    expect((await repo.listPages(ctx.run.id)).length).toBe(before)
  })

  it('reads a page once when its links differ only in tracking parameters', async () => {
    const ctx = await setUp({ numeric: true })
    await readHelpPages(ctx, { links: front(), items: [BLOCK_ITEM], alreadyRead: new Set(), pagesLeft: 15 })
    expect((await okPaths(ctx)).filter((p) => p === '/answer/48213')).toHaveLength(1)
  })
})

describe("readHelpPages, the company's official centres on another site", () => {
  const STATS_ITEM: AssessItem = {
    id: 'i3', guidelineId: 'g', category: 'Transparency', name: null,
    text: 'Does the platform publish data on report volumes and content removal?',
    helpText: null,
  }

  it('reads a centre on another site that the help pages link by an official name', async () => {
    const other = await startHelpSite()
    try {
      const ctx = await setUp({ transparencyUrl: `${other.url}/` })
      ctx.deps.guard = createUrlGuard({ allowedPrivateHosts: [help.host, other.host] })
      await readHelpPages(ctx, { links: front(), items: [STATS_ITEM], alreadyRead: new Set(), pagesLeft: 15 })
      expect(other.requests()).toContain('/')
    } finally {
      await other.close()
    }
  })
})

describe('sameHelpSite', () => {
  it.each([
    ['https://www.app.test/support', 'https://support.app.test/article/1', true],
    ['https://help.app.test/', 'https://privacycenter.app.test/policy', true],
    ['https://help.app.co.uk/', 'https://www.app.co.uk/safety', true],
    ['https://help.app.test/', 'https://other.test/', false],
    ['https://help.app.co.uk/', 'https://other.co.uk/', false],
    ['http://127.0.0.1:4000/', 'http://127.0.0.1:4000/x', true],
    ['http://127.0.0.1:4000/', 'http://127.0.0.1:5000/', false],
  ])('%s and %s: %s', (a, b, same) => {
    expect(sameHelpSite(a, b)).toBe(same)
  })
})

