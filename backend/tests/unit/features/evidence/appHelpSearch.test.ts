/** Searching a help centre with SafetyAudit's own signed-out reader: the fake help site in a real browser, in-memory storage made per test. */
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { searchFormUrl, searchHelp } from '../../../../src/features/evidence/appHelpSearch.js'
import { loadHelpPages } from '../../../../src/features/evidence/appHelpPages.js'
import type { AssessItem } from '../../../../src/features/evidence/assess.js'
import { closeBrowser, getBrowser } from '../../../../src/features/evidence/browser.js'
import { createMemoryAppRepository } from '../../../../src/features/evidence/memoryAppRepository.js'
import { createMemoryRepository } from '../../../../src/features/evidence/memoryRepository.js'
import type { ResolvedDeps, RunCtx } from '../../../../src/features/evidence/runnerShared.js'
import { createUrlGuard } from '../../../../src/features/evidence/urlGuard.js'
import { startHelpSite, type HelpSite, type HelpSiteOptions } from '../../../fixtures/helpSite.js'
import { quietLogUnlessTestFails, TEST_TIMEOUT_MS } from '../../../fixtures/pages.js'
import { fakeAudit } from '../../../fixtures/runnerWorld.js'

vi.setConfig({ testTimeout: TEST_TIMEOUT_MS * 3 })

const ITEM: AssessItem = { id: 'i1', guidelineId: 'g', category: 'Privacy', name: null, text: 'Can a teen make the account private?', helpText: null }
const PAGE = 'https://help.app.test/hc/en'
const form = (over: Partial<{ action: string; method: string; field: string }> = {}) => ({ action: '/search', method: 'get', field: 'q', ...over })

describe('searchFormUrl', () => {
  it('builds the results address of a GET search form', () => {
    expect(searchFormUrl({ url: PAGE, searchForms: [form()] }, 'private account')).toBe('https://help.app.test/search?q=private+account')
  })

  it('treats a form with no method as GET', () => {
    expect(searchFormUrl({ url: PAGE, searchForms: [form({ method: '' })] }, 'private')).toBe('https://help.app.test/search?q=private')
  })

  it.each(['query', 'search', 'keyword'])('uses a search box named "%s"', (field) => {
    expect(searchFormUrl({ url: PAGE, searchForms: [form({ field })] }, 'private')).toBe(`https://help.app.test/search?${field}=private`)
  })

  it('resolves a relative form address against the page', () => {
    expect(searchFormUrl({ url: PAGE, searchForms: [form({ action: 'results' })] }, 'x')).toBe('https://help.app.test/hc/results?q=x')
  })

  it.each([
    ['another website', 'https://www.search-engine.test/search'],
    ["the app's own site", 'https://www.app.test/search'],
  ])('gives no address for a form that leads to %s', (_, action) => {
    expect(searchFormUrl({ url: PAGE, searchForms: [form({ action })] }, 'private')).toBeNull()
  })

  it('gives no address for a POST form', () => {
    expect(searchFormUrl({ url: PAGE, searchForms: [form({ method: 'post' })] }, 'private')).toBeNull()
  })

  it('gives no address for a page with no form', () => {
    expect(searchFormUrl({ url: PAGE, searchForms: [] }, 'private')).toBeNull()
  })

  it('gives no address for a form with no search box', () => {
    expect(searchFormUrl({ url: PAGE, searchForms: [form({ field: '' })] }, 'private')).toBeNull()
  })

  it('gives no address for a form that leads to a script', () => {
    expect(searchFormUrl({ url: PAGE, searchForms: [form({ action: 'javascript:alert(1)' })] }, 'private')).toBeNull()
  })
})

describe('searchHelp', () => {
  let help: HelpSite
  let repo: ReturnType<typeof createMemoryRepository>

  async function setUp(site: HelpSiteOptions = {}, alsoAllowed: string[] = []): Promise<RunCtx> {
    quietLogUnlessTestFails()
    help = await startHelpSite({ search: true, ...site })
    repo = createMemoryRepository()
    const run = await repo.createRun({ projectId: 'p1', startedBy: null, scope: 'all', source: 'app' })
    const deps: ResolvedDeps = {
      repo,
      screenshots: repo,
      audit: fakeAudit([ITEM]),
      guard: createUrlGuard({ allowedPrivateHosts: [help.host, ...alsoAllowed] }),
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

  afterEach(async () => {
    await help?.close()
  })

  afterAll(async () => {
    await closeBrowser()
  })

  it('reads the results page and the articles it lists, and returns their addresses and titles', async () => {
    const ctx = await setUp()
    const { read } = await searchHelp(ctx, { text: 'private account', startUrls: [`${help.url}/`] })
    expect(read.map((r) => r.title)).toEqual(expect.arrayContaining(['Search results', 'Make your account private', 'Accounts for teens']))
    expect(read.length).toBeLessThanOrEqual(4)
    expect(help.requests()).toContain('/search')
  })

  it('types into a search box that has no form, presses Enter, and reads the results and their articles', async () => {
    const ctx = await setUp()
    const { read } = await searchHelp(ctx, { text: 'private account', startUrls: [`${help.url}/support`] })
    expect(read[0].url).toMatch(/\/search\?q=private(\+|%20)account$/)
    expect(read.map((r) => r.url).some((u) => u.endsWith('/private-account'))).toBe(true)
  })

  it('reads nothing when a typed search leads to another website', async () => {
    const ctx = await setUp()
    const { read } = await searchHelp(ctx, { text: 'private account', startUrls: [`${help.url}/support-away`] })
    expect(read).toEqual([])
  })

  it('does not type into a search box whose form sends the search to another website', async () => {
    const other = await startHelpSite({ search: true })
    try {
      const ctx = await setUp({ awayFormSite: other.url }, [other.host])
      const { read } = await searchHelp(ctx, { text: 'private account', startUrls: [`${help.url}/support-form-away`] })
      expect(read).toEqual([])
      expect(other.requests()).not.toContain('/search')
    } finally {
      await other.close()
    }
  })

  it('keeps nothing when the results page redirects to another website', async () => {
    const other = await startHelpSite({ search: true })
    try {
      const ctx = await setUp({ searchRedirectSite: other.url }, [other.host])
      const { read } = await searchHelp(ctx, { text: 'private account', startUrls: [`${help.url}/`] })
      expect(read.some((r) => r.url.startsWith(other.url))).toBe(false)
      expect(other.requests()).not.toContain('/private-account')
    } finally {
      await other.close()
    }
  })

  it('never opens a link on another site', async () => {
    const ctx = await setUp()
    const { read } = await searchHelp(ctx, { text: 'private account', startUrls: [`${help.url}/`] })
    expect(read.some((r) => r.url.includes('elsewhere.invalid'))).toBe(false)
  })

  it('reads nothing, and does not fail, when no start page has a search form', async () => {
    const ctx = await setUp()
    const { read } = await searchHelp(ctx, { text: 'private account', startUrls: [`${help.url}/careers`, `${help.url}/contact`] })
    expect(read).toEqual([])
    expect(help.requests()).not.toContain('/search')
  })

  it('stores the pages it read as help pages of the run, whose text reaches the judge', async () => {
    const ctx = await setUp()
    await searchHelp(ctx, { text: 'private account', startUrls: [`${help.url}/`] })
    const pages = await loadHelpPages(repo, createMemoryAppRepository(), 'p1', ctx.run.id)
    const urls = [...(pages?.urlOf.values() ?? [])]
    expect(urls.some((u) => u.endsWith('/private-account'))).toBe(true)
  })
})
