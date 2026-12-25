/**
 * A help-centre search for the AI's `search_help` action, made by SafetyAudit's own reader, which is never signed in: it finds a
 * search form on a help page, opens that search's results page, and reads the articles it lists. Nothing is typed into any test
 * account, and the app's sessions are never used. A GET search form (whose results are an ordinary page) is used first; a page
 * without one has its search box typed into by the same reader, and Enter pressed. The same guard as other help pages applies;
 * robots.txt is checked before a GET search is opened, but a typed search's results page is checked only once it has loaded
 * (its address is not known before), so a disallowed one is requested once and then dropped unread. The pages read are stored with the run, so they become help pages
 * for the judge. A failure is logged and reads nothing; it never stops the run.
 */
import { sameHelpSite } from './appHelpPages.js'
import { contentWords, matchedWords } from './appRelevance.js'
import { capturePages, type CapturedPageData } from './capture.js'
import { storePage } from './runnerCapture.js'
import { logRunProblem, type RunCtx } from './runnerShared.js'

export interface SearchForm {
  action: string
  method: string
  /** The name of the form's search box; empty when it has none. */
  field: string
}

export interface HelpSearchInput {
  /** The words to search for. */
  text: string
  /** Pages that may hold a search form: help pages the check saw, and the app's start page. */
  startUrls: readonly string[]
}

export interface HelpSearchResult {
  /** The usable pages read: the results page first, then the articles. */
  read: Array<{ url: string; title: string | null }>
}

/** At most this many start pages are looked at for a search form. */
const MAX_START_PAGES = 3
/** At most this many articles of the results page are read. */
const MAX_ARTICLES = 3

/** The results address of the first GET search form on the page's own host, with the search box set to `text`; null when the page has none. */
export function searchFormUrl(page: { url: string; searchForms: readonly SearchForm[] }, text: string): string | null {
  for (const form of page.searchForms) {
    const method = form.method.trim().toLowerCase()
    if ((method !== '' && method !== 'get') || form.field.trim() === '') continue
    let url: URL
    try {
      url = new URL(form.action.trim() === '' ? page.url : form.action.trim(), page.url)
    } catch {
      continue
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') continue
    // Results only on the help page's own host: never another website's search, nor the app's own.
    if (url.host !== new URL(page.url).host) continue
    url.hash = ''
    url.searchParams.set(form.field, text)
    return url.href
  }
  return null
}

/** The results page's links that fit the search best: same site, sharing a word with the search, in page order. */
function articlesOf(results: CapturedPageData, text: string): string[] {
  const from = results.finalUrl ?? results.url
  const words = contentWords(text)
  const fits = (results.anchors ?? []).filter((a) => /^https?:/i.test(a.url) && sameHelpSite(a.url, from) && matchedWords(words, `${a.text} ${a.url}`).length > 0)
  return [...new Set(fits.map((a) => a.url))].filter((url) => url !== from).slice(0, MAX_ARTICLES)
}

/** Reads the pages, storing each with the run; returns the pages read. */
async function read(ctx: RunCtx, urls: string[], keep: (page: CapturedPageData) => Promise<void>, searchFor?: string): Promise<void> {
  if (urls.length === 0) return
  await capturePages({
    searchFor,
    browser: await ctx.browser(),
    guard: ctx.deps.guard,
    startUrls: urls,
    respectRobots: true,
    signal: ctx.signal,
    limits: { maxPages: urls.length, maxDepth: 0 },
    onPage: keep,
  })
}

/** Searches a help centre for `text` (see the file comment). */
export async function searchHelp(ctx: RunCtx, input: HelpSearchInput): Promise<HelpSearchResult> {
  const pages: HelpSearchResult['read'] = []
  try {
    // The start pages are only looked at for their search form; they are not stored again.
    let resultsUrl: string | null = null
    for (const start of [...new Set(input.startUrls)].slice(0, MAX_START_PAGES)) {
      await read(ctx, [start], async (data) => {
        if (resultsUrl === null && data.accessStatus === 'ok') resultsUrl = searchFormUrl({ url: data.finalUrl ?? data.url, searchForms: data.searchForms ?? [] }, input.text)
      })
      if (resultsUrl !== null || ctx.signal.aborted) break
    }
    let results: CapturedPageData | null = null
    const store = async (data: CapturedPageData): Promise<void> => {
      const stored = await storePage(ctx, data)
      if (stored && data.accessStatus === 'ok') pages.push({ url: data.finalUrl ?? data.url, title: data.title })
    }
    const keepResults = async (data: CapturedPageData): Promise<void> => {
      await store(data)
      if (data.accessStatus === 'ok') results = data
    }
    // Results only on the help page's own host: a search, or a redirect, that ends on another site keeps nothing.
    const onHostOf = (address: string) => (data: CapturedPageData) => new URL(data.finalUrl ?? data.url).host === new URL(address).host
    if (resultsUrl !== null) {
      const onResultsHost = onHostOf(resultsUrl)
      await read(ctx, [resultsUrl], async (data) => (onResultsHost(data) ? keepResults(data) : undefined))
    }
    else {
      // No GET search form: the words are typed into a start page's search box (one with no form, as some help centres have).
      for (const start of [...new Set(input.startUrls)].slice(0, MAX_START_PAGES)) {
        await read(ctx, [start], async (data) => (data.searched === true && onHostOf(start)(data) ? keepResults(data) : undefined), input.text)
        if (results !== null || ctx.signal.aborted) break
      }
    }
    if (results !== null) await read(ctx, articlesOf(results, input.text), store)
  } catch (err) {
    if (ctx.signal.aborted) throw err
    logRunProblem(ctx, 'Could not search the help pages', err)
  }
  return { read: pages }
}
