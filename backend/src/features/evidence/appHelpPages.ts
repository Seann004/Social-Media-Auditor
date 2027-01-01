/**
 * Help pages (a Help Center, a safety page, a policy) can state what an app does where the app itself does not show it, such
 * as a default for new accounts. They come from two places, for any platform: the help pages the app itself links to, which
 * an app run reads after its checks with no AI (readHelpPages), and any the auditor listed in the project's pages run. For
 * each item, the judge gets the few passages of them that best match its wording. No AI call here.
 */
import type { AssessItem } from './assess.js'
import { isHelpName, type HelpLink } from './appHelpLinks.js'
import type { AppRepository } from './appRepository.js'
import { contentWords, matchedWords, relevance } from './appRelevance.js'
import { capturePages } from './capture.js'
import { queryOf } from './runnerAssess.js'
import { storePage } from './runnerCapture.js'
import { logRunProblem, type RunCtx } from './runnerShared.js'
import { APP_HELP_PASSAGES, SCREENS_FRESH_MS } from './config.js'
import type { EvidenceRepository } from './repository.js'
import type { PageSummary, Passage } from './types.js'

/** One run's help pages: the run to search, and which of its pages are help pages. */
export interface HelpSource {
  runId: string
  pageIds: ReadonlySet<string>
}

/** Where the help passages are, and the address of each help page. */
export interface HelpPages {
  sources: readonly HelpSource[]
  urlOf: ReadonlyMap<string, string>
}

/**
 * The help passages that best match the item, from every source: only the help pages' own passages are read (a run-wide
 * search would let the step pages of an app run crowd them out), ordered by how much of the item's wording they hold. None
 * that hold none of it; repeated texts once; at most `max`.
 */
export async function helpPassagesFor(repo: EvidenceRepository, item: AssessItem, help: HelpPages, max: number = APP_HELP_PASSAGES): Promise<Passage[]> {
  const pageIds = [...new Set(help.sources.flatMap((s) => [...s.pageIds]))]
  if (pageIds.length === 0) return []
  const found = await repo.listPassagesOfPages(pageIds)
  const itemWords = contentWords(queryOf(item))
  // A page whose address names the item's topic (".../child-sexual-exploitation/") is about it, whatever its words.
  const addressScore = new Map(pageIds.map((id) => [id, relevance(itemWords, addressWords(help.urlOf.get(id)))]))
  const seen = new Set<string>()
  const perPage = new Map<string, number>()
  return found
    .map((p, at) => {
      const text = relevance(itemWords, p.text)
      return { p, at, text, score: text + ADDRESS_WEIGHT * (addressScore.get(p.pageId) ?? 0) }
    })
    .filter(({ p, text }) => {
      if (text === 0 || seen.has(p.text)) return false
      seen.add(p.text)
      return true
    })
    .sort((x, y) => y.score - x.score || x.at - y.at)
    .filter(({ p }) => {
      const taken = perPage.get(p.pageId) ?? 0
      if (taken >= HELP_PASSAGES_PER_PAGE) return false
      perPage.set(p.pageId, taken + 1)
      return true
    })
    .slice(0, max)
    .map(({ p }) => p)
}

/** How much more a word in a help page's address counts than a word in its text. */
const ADDRESS_WEIGHT = 2
/** At most this many passages of one help page, so one long policy does not fill the list. */
const HELP_PASSAGES_PER_PAGE = 2

/** The words of an address's path ("/policies/child-sexual-exploitation/" gives "policies child sexual exploitation"). */
function addressWords(url: string | undefined): string {
  if (url === undefined) return ''
  try {
    return new URL(url).pathname.replace(/[^a-z]+/gi, ' ')
  } catch {
    return ''
  }
}

/** The pages of one run. */
interface RunPages {
  runId: string
  pages: readonly PageSummary[]
}

const addressOf = (page: PageSummary): string => page.finalUrl ?? page.url
const keyOf = (page: PageSummary): string => helpPageKey(addressOf(page))
const readable = (pages: readonly PageSummary[]): PageSummary[] => pages.filter((p) => p.accessStatus === 'ok')
/** Whether the page was loaded by its address, as help pages are. A screen of the app is stored without an HTTP status (recordStep). */
const isLoaded = (page: PageSummary): boolean => page.httpStatus !== null

/** The runs without the pages that a run before them has too. */
function withoutRepeats(runs: readonly RunPages[]): RunPages[] {
  const seen = new Set<string>()
  return runs.map(({ runId, pages }) => {
    const fresh = pages.filter((p) => !seen.has(keyOf(p)))
    fresh.forEach((p) => seen.add(keyOf(p)))
    return { runId, pages: fresh }
  })
}

/**
 * The help pages for the judge of items checked in the app: those that these app runs read themselves, which are their pages that
 * no step of theirs points to (of two copies the one of the run named first), and those of the project's latest finished pages
 * run. A screen whose step was never recorded, since the server stopped in between, isn't one. Undefined when there are none.
 */
export async function helpPagesOfRuns(repo: EvidenceRepository, appRepo: AppRepository, projectId: string, runIds: readonly string[]): Promise<HelpPages | undefined> {
  const stepPages = new Set((await Promise.all(runIds.map((id) => appRepo.listSteps(id)))).flat().flatMap((s) => s.pageId ?? []))
  const runs = await Promise.all(runIds.map(async (runId): Promise<RunPages> => ({ runId, pages: await repo.listPageSummaries(runId) })))
  // A step's page is the app itself, and so is an extra copy of it.
  const stepAddresses = new Set(runs.flatMap(({ pages }) => pages.filter((p) => stepPages.has(p.id)).map(keyOf)))
  const found = runs.map(({ runId, pages }) => ({ runId, pages: readable(pages).filter((p) => isLoaded(p) && !stepAddresses.has(keyOf(p))) }))
  const pagesRun = await repo.latestResultRunOfSource(projectId, 'pages')
  const listed = pagesRun === null ? [] : [{ runId: pagesRun.capturedInRunId, pages: readable(await repo.listPageSummaries(pagesRun.capturedInRunId)) }]
  const sources = [...withoutRepeats(found), ...listed].filter(({ pages }) => pages.length > 0)
  if (sources.length === 0) return undefined
  return {
    sources: sources.map(({ runId, pages }) => ({ runId, pageIds: new Set(pages.map((p) => p.id)) })),
    urlOf: new Map(sources.flatMap(({ pages }) => pages.map((p) => [p.id, addressOf(p)] as const))),
  }
}

/** The same for one app run: the one whose steps are judged. */
export const loadHelpPages = (repo: EvidenceRepository, appRepo: AppRepository, projectId: string, appRunId: string): Promise<HelpPages | undefined> =>
  helpPagesOfRuns(repo, appRepo, projectId, [appRunId])

export interface HelpReadInput {
  /** The help links the app showed. */
  links: readonly HelpLink[]
  /** The app's address: its start page is read too, for the links to the official centres its footer shows. */
  appUrl?: string
  /** The run's checklist items: a deeper help page is read only when its address shares words with them. */
  items: readonly AssessItem[]
  /** Help addresses this run has already read from. */
  alreadyRead: ReadonlySet<string>
  /** Help pages saved a short while ago (freshHelpKeys): they aren't read again, since items are answered from the saved copy. */
  saved?: ReadonlySet<string>
  /** How many more help pages the run may read. */
  pagesLeft: number
  /** Called once before the first page is opened, when there is something to read: to make room in memory. */
  before?: () => Promise<void>
}

export interface HelpReadResult {
  /** The help addresses read from this time. */
  started: string[]
  /** Every address read this time, start pages and the pages its links led to: none needs reading again in the run. */
  read: string[]
  /** The pages read that could be used, in the order read. */
  pages: Array<{ url: string; title: string | null }>
  /** Every page visited, usable or not: what counts against the run's help page limit. */
  visited: number
}

/** Words of a help center's hub pages ("Staying safe", "Privacy and security"): a link with one may lead to the page on an item. */
const HUB_WORDS = contentWords('safe safety privacy security account teen parent family report block wellbeing protect')
/** How many of the best-matching links each round reads, at most. */
const HELP_LINKS_PER_ROUND = 8
/** How many rounds of links, after the help pages the app linked to: two reach a page behind a hub page. */
const HELP_ROUNDS = 2
/** Parameters that only say where a link was clicked ("?helpref=…", "utm_…"): two links that differ only in them are one page. */
const TRACKING_PARAM = /^(?:utm_.*|.*ref|ref_.*|entry_point|source|from|fbclid|gclid)$/i

/** A help address without tracking parameters or a fragment: the key a page is read once by. */
export function helpPageKey(url: string): string {
  const u = new URL(url)
  u.hash = ''
  for (const name of [...u.searchParams.keys()]) if (TRACKING_PARAM.test(name)) u.searchParams.delete(name)
  return u.href
}

/** The saved help pages that needn't be read again yet, as they have text and aren't old, by the address that was asked for and the one it led to. */
export async function freshHelpKeys(repo: Pick<EvidenceRepository, 'getPageSummaries' | 'listPassagesOfPages'>, help: HelpPages | undefined, now: number): Promise<Set<string>> {
  const ids = [...new Set((help?.sources ?? []).flatMap((s) => [...s.pageIds]))]
  if (ids.length === 0) return new Set()
  const [pages, passages] = await Promise.all([repo.getPageSummaries(ids), repo.listPassagesOfPages(ids)])
  const withText = new Set(passages.map((p) => p.pageId))
  return new Set(pages.filter((p) => withText.has(p.id) && now - Date.parse(p.capturedAt) < SCREENS_FRESH_MS).flatMap((p) => [p.url, p.finalUrl ?? p.url].map(helpPageKey)))
}

/**
 * How well a help link fits the items: twice the words it shares with the best-matching item, plus one per hub word, from the
 * words it shows and its address. Zero means it is not read.
 */
export function helpLinkScore(itemWords: readonly ReadonlySet<string>[], link: { url: string; text: string }): number {
  const words = `${link.text} ${new URL(link.url).pathname.replace(/[^a-z]+/gi, ' ')}`
  const best = Math.max(0, ...itemWords.map((w) => matchedWords(w, words).length))
  return best * 2 + matchedWords(HUB_WORDS, words).length
}

/** Second-level labels under which a country's sites are named (app.co.uk): the site is then the last three labels. */
const SHARED_SECOND_LEVEL = /^(?:co|com|org|net|gov|edu|ac|or|ne|go)$/

/** A host's site: its last two labels, or three under a shared second level; an address or a host with a port stays whole. */
function siteOf(url: URL): string {
  const host = url.hostname.toLowerCase()
  if (/^[\d.]+$/.test(host) || host.includes(':')) return url.host
  const labels = host.split('.')
  const keep = labels.length >= 3 && SHARED_SECOND_LEVEL.test(labels[labels.length - 2] ?? '') ? 3 : 2
  return labels.slice(-keep).join('.')
}

/** Whether two help addresses are on one site: support.app.test and www.app.test are; app.test and other.test are not. */
export function sameHelpSite(a: string, b: string): boolean {
  try {
    return siteOf(new URL(a)) === siteOf(new URL(b))
  } catch {
    return false
  }
}

/** The start page of the app's site (its address without path), or null without one. */
function startPageOf(appUrl: string | undefined): string | null {
  if (appUrl === undefined) return null
  try {
    return new URL('/', appUrl).href
  } catch {
    return null
  }
}

/** A link found on the help pages read so far, with how well it fits the items: at best, and each one. */
interface HelpCandidate {
  url: string
  score: number
  perItem: number[]
}

const bestFor = (item: number, candidates: readonly HelpCandidate[]): HelpCandidate | undefined =>
  candidates.filter((c) => (c.perItem[item] ?? 0) > 0).sort((a, b) => (b.perItem[item] ?? 0) - (a.perItem[item] ?? 0))[0]

/** Each item's own best link, so that every item gets a page that fits it. */
function ownLinks(candidates: readonly HelpCandidate[], items: number, max: number): string[] {
  const picked: string[] = []
  for (let i = 0; i < items && picked.length < max; i++) {
    const best = bestFor(i, candidates.filter((c) => !picked.includes(c.url)))
    if (best !== undefined) picked.push(best.url)
  }
  return picked
}

/** The links that are the best one for the most items: with fewer pages than items, those further down the list are not left out. */
function sharedLinks(candidates: readonly HelpCandidate[], items: number, max: number): string[] {
  const wanted = Array.from({ length: items }, (_, i) => bestFor(i, candidates)?.url)
  const votes = (c: HelpCandidate): number => wanted.filter((url) => url === c.url).length
  return candidates
    .map((c) => ({ c, votes: votes(c) }))
    .filter((v) => v.votes > 0)
    .sort((a, b) => b.votes - a.votes || b.c.score - a.c.score)
    .slice(0, max)
    .map((v) => v.c.url)
}

/**
 * The links one round reads: first the ones that fit the items best, then the best remaining ones overall; never more than
 * HELP_LINKS_PER_ROUND (or one per item, if more) or the pages left. Before the last round, pages are kept back for it, so that a
 * page behind a hub page is still reached: one per item, or half of those left when the list is longer than that.
 */
export function roundPicks(candidates: readonly HelpCandidate[], items: number, last: boolean, left: number): string[] {
  const isLongList = !last && items > left / 2
  const max = Math.min(Math.max(HELP_LINKS_PER_ROUND, items), isLongList ? Math.max(1, Math.floor(left / 2)) : left)
  const picked = items > max ? sharedLinks(candidates, items, max) : ownLinks(candidates, items, max)
  const room = last || isLongList ? max : Math.min(max, left - items)
  const rest = candidates.filter((c) => !picked.includes(c.url)).sort((a, b) => b.score - a.score)
  return [...picked, ...rest.map((c) => c.url)].slice(0, Math.max(picked.length, room))
}

/**
 * Reads, with no AI, the help pages the app linked to and not yet read in this run, then, best first, the links on them to the
 * same site whose words fit the items (two rounds, so a page behind a hub page is reached), within the page limit. Of the pages
 * it picks, those saved a short while ago aren't read again, except before the last round the one that fits an item best: a new
 * page may be behind it. A page is read once, whatever tracking parameters its links carry. The same guard and robots.txt rules as a pages run apply. The pages
 * are stored with the run. A failure is logged and reads nothing more; it never stops the run.
 */
export async function readHelpPages(ctx: RunCtx, input: HelpReadInput): Promise<HelpReadResult> {
  const appStart = startPageOf(input.appUrl)
  const started = [...new Set([...input.links.map((l) => l.url), ...(appStart === null ? [] : [appStart])])].filter((url) => !input.alreadyRead.has(url))
  if (started.length === 0 || input.pagesLeft <= 0) return { started: [], read: [], pages: [], visited: 0 }
  // The app's own start page is not a help page: from it only short links that read like help are followed, not posts.
  const startKey = appStart !== null && !input.links.some((l) => helpPageKey(l.url) === helpPageKey(appStart)) ? helpPageKey(appStart) : null
  const itemWords = input.items.map((item) => contentWords(queryOf(item)))
  const pages: HelpReadResult['pages'] = []
  let visited = 0
  // Pages that were picked but are saved already. They count for the limit, or others would be read in their place.
  let skipped = 0
  let read: ReadonlySet<string> = new Set([...input.alreadyRead].map(helpPageKey))
  let readNow: string[] = []
  let candidates = new Map<string, HelpCandidate>()
  const readRound = async (urls: string[]): Promise<void> => {
    read = new Set([...read, ...urls.map(helpPageKey)])
    readNow = [...readNow, ...urls]
    await capturePages({
      browser: await ctx.browser(),
      guard: ctx.deps.guard,
      startUrls: urls,
      respectRobots: true,
      signal: ctx.signal,
      limits: { maxPages: Math.min(urls.length, input.pagesLeft - visited), maxDepth: 0 },
      onPage: async (data) => {
        visited += 1
        const stored = await storePage(ctx, data)
        if (stored && data.accessStatus === 'ok') pages.push({ url: data.finalUrl ?? data.url, title: data.title })
        const from = data.finalUrl ?? data.url
        const fromStart = startKey !== null && (helpPageKey(data.url) === startKey || helpPageKey(from) === startKey)
        const next = new Map(candidates)
        for (const anchor of data.anchors ?? []) {
          // Another site only for the company's own official pages ("Transparency Center"), named as such.
          const official = isHelpName(anchor.text)
          if (!/^https?:/i.test(anchor.url) || (!sameHelpSite(anchor.url, from) && !official)) continue
          if (fromStart && !official && !isShortHelpLike(itemWords, anchor)) continue
          const key = helpPageKey(anchor.url)
          if (read.has(key)) continue
          const perItem = itemWords.map((w) => Math.max(helpLinkScore([w], anchor), official ? 1 : 0))
          const score = Math.max(0, ...perItem)
          const known = next.get(key)
          if (score > 0) next.set(key, { url: key, score: Math.max(score, known?.score ?? 0), perItem: perItem.map((v, i) => Math.max(v, known?.perItem[i] ?? 0)) })
        }
        candidates = next
      },
    })
  }
  try {
    await input.before?.()
    await readRound(started.slice(0, input.pagesLeft))
    for (let round = 0; round < HELP_ROUNDS && visited + skipped < input.pagesLeft && !ctx.signal.aborted; round++) {
      const isLast = round === HELP_ROUNDS - 1
      const open = [...candidates.values()].filter((c) => !read.has(c.url))
      const best = roundPicks(open, itemWords.length, isLast, input.pagesLeft - visited - skipped)
      if (best.length === 0) break
      const hubs = isLast ? [] : ownLinks(open, itemWords.length, best.length)
      const toRead = best.filter((url) => input.saved?.has(url) !== true || hubs.includes(url))
      skipped += best.length - toRead.length
      read = new Set([...read, ...best])
      if (toRead.length > 0) await readRound(toRead)
    }
  } catch (err) {
    if (ctx.signal.aborted) throw err
    logRunProblem(ctx, 'Could not read the help pages the app links to', err)
  }
  return { started, read: readNow, pages, visited }
}

/** Words at most in a link from the start page that is followed for its words: help links are short, post captions long. */
const START_LINK_WORDS = 6

/** A start-page link that reads like help by the words it shows (its address is not counted: a post's address names its author). */
function isShortHelpLike(itemWords: readonly ReadonlySet<string>[], anchor: { url: string; text: string }): boolean {
  const words = anchor.text.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0 || words.length > START_LINK_WORDS) return false
  return helpLinkScore(itemWords, { url: new URL(anchor.url).origin, text: anchor.text }) > 0
}
