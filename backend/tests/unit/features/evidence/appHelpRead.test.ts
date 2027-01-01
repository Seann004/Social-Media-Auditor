/** Reading the help pages an app links to, with no AI: the fake help site in a real browser, in-memory storage made per test. */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { freshHelpKeys, helpPageKey, readHelpPages, roundPicks, sameHelpSite } from '../../../../src/features/evidence/appHelpPages.js'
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

  it('makes room before the first page opens, and only when there is something to read', async () => {
    const ctx = await setUp()
    const before = vi.fn(async () => expect(help.requests()).toEqual([]))
    await readHelpPages(ctx, { links: front(), items: [TEEN_ITEM], alreadyRead: new Set([`${help.url}/`]), pagesLeft: 15, before })
    expect(before).not.toHaveBeenCalled()
    await readHelpPages(ctx, { links: front(), items: [TEEN_ITEM], alreadyRead: new Set(), pagesLeft: 15, before })
    expect(before).toHaveBeenCalledTimes(1)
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

  it('does not read a page again that was saved a short while ago', async () => {
    const ctx = await setUp()
    const saved = new Set([helpPageKey(`${help.url}/reporting`)])
    await readHelpPages(ctx, { links: front(), items: [TEEN_ITEM], alreadyRead: new Set(), saved, pagesLeft: 15 })
    expect((await okPaths(ctx)).sort()).toEqual(['/', '/teen-accounts'])
  })

  it('reads no other pages in place of the saved ones: only the front page and the one that fits the item best, for new links', async () => {
    const ctx = await setUp({ topics: 30 })
    const input = { links: front(), items: [TEEN_ITEM], alreadyRead: new Set<string>(), pagesLeft: 15 }
    const first = await readHelpPages(ctx, input)
    expect(first.visited).toBe(15)
    const again = await readHelpPages(ctx, { ...input, saved: new Set(first.read.map(helpPageKey)) })
    expect(again.visited).toBe(2)
  })

  it('still reaches a new page behind a saved one', async () => {
    const ctx = await setUp({ numeric: true })
    const item: AssessItem = { ...TEEN_ITEM, text: 'Can a user stay safe by blocking someone, and what happens when they block them?' }
    const saved = new Set([helpPageKey(`${help.url}/topic/7731`)])
    await readHelpPages(ctx, { links: front(), items: [item], alreadyRead: new Set(), saved, pagesLeft: 15 })
    expect(await okPaths(ctx)).toContain('/answer/48213')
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

describe('the help pages of a long checklist', () => {
  /** One link per item that fits it best, and every other item a little. */
  const oneEach = (n: number) => Array.from({ length: n }, (_, i) => ({ url: `https://help.test/${i}`, score: 8, perItem: Array.from({ length: n }, (_x, item) => (item === i ? 8 : 1)) }))
  const link = (url: string, perItem: number[]) => ({ url, score: Math.max(...perItem), perItem })

  it('with 100 items and 60 pages, the first round takes 30 of them and the last the other 30', () => {
    expect(roundPicks(oneEach(100), 100, false, 60)).toHaveLength(30)
    expect(roundPicks(oneEach(100), 100, true, 30)).toHaveLength(30)
  })

  it('the page that fits the most items best comes first, wherever they stand in the list', () => {
    const links = [link('own-of-1', [9, 1, 1, 1]), link('own-of-2', [1, 9, 1, 1]), link('of-3-and-4', [1, 1, 5, 5])]
    expect(roundPicks(links, 4, false, 4)).toEqual(['of-3-and-4', 'own-of-1'])
    expect(roundPicks(links, 4, true, 1)).toEqual(['of-3-and-4'])
  })

  it('pages that fit no item best fill the round, the best ones first', () => {
    const links = [link('fits-all', [9, 9, 9, 9, 9, 9]), link('so-so', [2, 2, 2, 2, 2, 2]), link('better', [3, 3, 3, 3, 3, 3])]
    expect(roundPicks(links, 6, false, 6)).toEqual(['fits-all', 'better', 'so-so'])
  })

  it('a short list is read as before: a page for each item, and one per item kept back', () => {
    const links = [link('a', [9, 9]), link('b', [5, 5]), link('c', [1, 1]), link('d', [1, 1])]
    expect(roundPicks(links, 2, false, 5)).toEqual(['a', 'b', 'c'])
  })

  it('the only page left is still read', () => {
    expect(roundPicks([link('a', [9])], 1, false, 1)).toEqual(['a'])
  })

  it('a page behind a hub page is still reached', async () => {
    const ctx = await setUp({ numeric: true, topics: 30 })
    const about = (id: string, text: string): AssessItem => ({ id, guidelineId: 'g', category: 'Safety', name: null, text, helpText: null })
    const items = [
      about('safe', 'Does the app help with staying safe?'),
      about('block', 'What happens when a user blocks someone?'),
      ...Array.from({ length: 28 }, (_, i) => about(`t${i}`, 'Is there a teen privacy topic?')),
    ]
    const result = await readHelpPages(ctx, { links: front(), items, alreadyRead: new Set(), pagesLeft: 12 })
    expect(await okPaths(ctx)).toContain('/answer/48213')
    expect(result.visited).toBeLessThanOrEqual(12)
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

describe('freshHelpKeys', () => {
  it('names the saved help pages by the address asked for and the one it led to, and leaves out old ones and those without text', async () => {
    const store = createMemoryRepository()
    const run = await store.createRun({ projectId: 'p1', startedBy: null, scope: 'all', source: 'app' })
    const page = { httpStatus: 200, accessStatus: 'ok' as const, accessDetail: null, title: 'Teens', text: '', accessibilitySnapshot: null, screenshotPath: null, contentHash: null }
    const { id } = await store.addPage(run.id, { ...page, url: 'https://help.test/old?utm_source=x', finalUrl: 'https://help.test/new' })
    await store.addPassages(id, [{ position: 0, kind: 'text', text: 'Teen accounts start private.' }])
    const empty = await store.addPage(run.id, { ...page, url: 'https://help.test/empty', finalUrl: null })
    const help = { sources: [{ runId: run.id, pageIds: new Set([id, empty.id]) }], urlOf: new Map() }
    const savedAt = Date.parse((await store.getPageSummaries([id]))[0]!.capturedAt)
    expect([...(await freshHelpKeys(store, help, savedAt + 1_000))].sort()).toEqual(['https://help.test/new', 'https://help.test/old'])
    expect((await freshHelpKeys(store, help, savedAt + 8 * 24 * 3_600_000)).size).toBe(0)
    expect((await freshHelpKeys(store, undefined, savedAt)).size).toBe(0)
  })
})
