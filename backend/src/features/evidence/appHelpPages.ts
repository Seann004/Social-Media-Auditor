/**
 * Help pages (a Help Center, a safety page, a policy) can state what an app does where the app itself does not show it, such
 * as a default for new accounts. They come from two places, for any platform: the help pages the app itself links to, which
 * an app run reads after its checks with no AI (readHelpPages), and any the auditor listed in the project's pages run. For
 * each item, the judge gets the few passages of them that best match its wording. No AI call here.
 */
import type { AssessItem } from './assess.js'
import type { HelpLink } from './appHelpLinks.js'
import type { AppRepository } from './appRepository.js'
import { contentWords, matchedWords, relevance } from './appRelevance.js'
import { capturePages } from './capture.js'
import { queryOf } from './runnerAssess.js'
import { storePage } from './runnerCapture.js'
import { logRunProblem, type RunCtx } from './runnerShared.js'
import { APP_HELP_PASSAGES } from './config.js'
import type { EvidenceRepository } from './repository.js'
import type { CapturedPage, Passage } from './types.js'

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
  const seen = new Set<string>()
  return found
    .map((p, at) => ({ p, at, score: relevance(itemWords, p.text) }))
    .filter(({ p, score }) => {
      if (score === 0 || seen.has(p.text)) return false
      seen.add(p.text)
      return true
    })
    .sort((x, y) => y.score - x.score || x.at - y.at)
    .slice(0, max)
    .map(({ p }) => p)
}

const readable = (pages: readonly CapturedPage[]): CapturedPage[] => pages.filter((p) => p.accessStatus === 'ok')

/**
 * The help pages for the judge of an app run: those the app run (`appRunId`, the run whose steps are judged) read itself,
 * which are its pages that no step points to, and those of the project's latest finished pages run. Undefined when neither has any.
 */
export async function loadHelpPages(repo: EvidenceRepository, appRepo: AppRepository, projectId: string, appRunId: string): Promise<HelpPages | undefined> {
  const stepPages = new Set((await appRepo.listSteps(appRunId)).flatMap((s) => (s.pageId === null ? [] : [s.pageId])))
  const found = readable(await repo.listPages(appRunId)).filter((p) => !stepPages.has(p.id))
  const pagesRun = await repo.latestResultRunOfSource(projectId, 'pages')
  const listed = pagesRun === null ? [] : readable(await repo.listPages(pagesRun.capturedInRunId))
  const sources = [
    ...(found.length === 0 ? [] : [{ runId: appRunId, pageIds: new Set(found.map((p) => p.id)) }]),
    ...(pagesRun === null || listed.length === 0 ? [] : [{ runId: pagesRun.capturedInRunId, pageIds: new Set(listed.map((p) => p.id)) }]),
  ]
  if (sources.length === 0) return undefined
  return { sources, urlOf: new Map([...found, ...listed].map((p) => [p.id, p.finalUrl ?? p.url])) }
}

export interface HelpReadInput {
  /** The help links the app showed. */
  links: readonly HelpLink[]
  /** The run's checklist items: a deeper help page is read only when its address shares words with them. */
  items: readonly AssessItem[]
  /** Help addresses this run has already read from. */
  alreadyRead: ReadonlySet<string>
  /** How many more help pages the run may read. */
  pagesLeft: number
}

export interface HelpReadResult {
  /** The help addresses read from this time. */
  started: string[]
  /** The pages read that could be used, in the order read. */
  pages: Array<{ url: string; title: string | null }>
  /** Every page visited, usable or not: what counts against the run's help page limit. */
  visited: number
}

/** Whether a link's address shares words with the items ("…/privacy-and-safety/teen-accounts" for a teen-privacy item). */
function addressMatches(itemWords: ReadonlySet<string>): (url: string) => boolean {
  return (url) => matchedWords(itemWords, new URL(url).pathname.replace(/[^a-z]+/gi, ' ')).length > 0
}

/**
 * Reads, with no AI, the help pages the app linked to and not yet read in this run: each one, and the links on it to the same
 * site whose address matches the items, within the page limit. The same guard and robots.txt rules as a pages run apply.
 * The pages are stored with the run. A failure is logged and reads nothing; it never stops the run.
 */
export async function readHelpPages(ctx: RunCtx, input: HelpReadInput): Promise<HelpReadResult> {
  const started = [...new Set(input.links.map((l) => l.url))].filter((url) => !input.alreadyRead.has(url))
  if (started.length === 0 || input.pagesLeft <= 0) return { started: [], pages: [], visited: 0 }
  const pages: HelpReadResult['pages'] = []
  let visited = 0
  try {
    await capturePages({
      browser: await ctx.browser(),
      guard: ctx.deps.guard,
      startUrls: started,
      respectRobots: true,
      signal: ctx.signal,
      limits: { maxPages: input.pagesLeft, maxDepth: 1 },
      followLink: addressMatches(contentWords(input.items.map(queryOf).join(' '))),
      onPage: async (data) => {
        visited += 1
        const stored = await storePage(ctx, data)
        if (stored && data.accessStatus === 'ok') pages.push({ url: data.finalUrl ?? data.url, title: data.title })
      },
    })
  } catch (err) {
    if (ctx.signal.aborted) throw err
    logRunProblem(ctx, 'Could not read the help pages the app links to', err)
  }
  return { started, pages, visited }
}
