import {
  findFileLikeLinks,
  MAX_FILE_LIKE_LINKS,
  MAX_PAGES_TO_VISIT,
  mergeDocuments,
  pickPagesToVisit,
  stableAddress,
  type DocumentLink,
  type PageLink,
} from './documentLinks.js'
import type { OpenedUrl, WebReader } from './webDocument.js'

type OpenedPage = Extract<OpenedUrl, { kind: 'page' }>

export interface SearchOptions {
  /** Pages one level down to look at. */
  maxPages?: number
  /** Pages open at the same time. */
  parallel?: number
  /** The longest the whole search may take. */
  deadlineMs?: number
  /** Links that may be documents without saying PDF, asked about per page. */
  maxProbes?: number
}

export interface SearchResult {
  /** The typed page's documents first, then those found one level down, each once. */
  documents: DocumentLink[]
  /** Pages one level down that refused, failed, led to another website, or were too slow. */
  unopened: number
}

const DEFAULTS = { maxPages: MAX_PAGES_TO_VISIT, parallel: 3, deadlineMs: 120_000, maxProbes: MAX_FILE_LIKE_LINKS }

/** Runs the tasks, a few at a time, and stops starting new ones once `stopped` says so. */
async function inTurns<T>(items: readonly T[], parallel: number, stopped: () => boolean, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  const worker = async () => {
    while (next < items.length && !stopped()) await work(items[next++])
  }
  await Promise.all(Array.from({ length: Math.min(parallel, items.length) }, worker))
}

/**
 * The documents of a web page and of the same-site pages it links to, one level down. Also asks links that look
 * like files whether they give a PDF. A page that cannot be opened is counted, never a reason to fail the search.
 */
export async function searchDocuments(web: WebReader, opened: OpenedPage, names: readonly string[], options: SearchOptions = {}): Promise<SearchResult> {
  const { maxPages, parallel, deadlineMs, maxProbes } = { ...DEFAULTS, ...options }
  let timer: ReturnType<typeof setTimeout> | undefined
  let timeIsUp = false
  const deadline = new Promise<'late'>((done) => { timer = setTimeout(() => { timeIsUp = true; done('late') }, deadlineMs) })
  const inTime = <T>(work: Promise<T>): Promise<T | 'late'> => Promise.race([work, deadline])

  async function probe(links: readonly PageLink[], pageUrl: string, foundOn?: DocumentLink['foundOn']): Promise<DocumentLink[]> {
    const ask = web.isPdfLink?.bind(web)
    if (!ask) return []
    const found: DocumentLink[] = []
    await inTurns(findFileLikeLinks(links, pageUrl, maxProbes), parallel, () => timeIsUp, async (link) => {
      const isPdf = await inTime(ask(link.url).catch(() => false))
      if (isPdf === true) found.push(foundOn ? { ...link, foundOn } : link)
    })
    return found
  }

  try {
    const links = opened.links ?? []
    const own = await probe(links, opened.url)
    const confirmed = new Set(own.map((doc) => stableAddress(doc.url)))
    const pages = pickPagesToVisit(links, opened.url, names, maxPages).filter((link) => !confirmed.has(stableAddress(link.url)))
    const host = new URL(opened.url).hostname
    const deeper = new Map<string, DocumentLink[]>()

    await inTurns(pages, parallel, () => timeIsUp, async (link) => {
      const result = await inTime(web.open(link.url).catch(() => null))
      if (result === 'late' || result === null) return
      if (result.kind === 'pdf') {
        deeper.set(link.url, [{ url: link.url, label: link.text.replace(/\s+/g, ' ').trim() || link.url }])
        return
      }
      if (new URL(result.url).hostname !== host) return
      const foundOn = { url: result.url, title: result.title }
      const probed = await probe(result.links ?? [], result.url, foundOn)
      deeper.set(link.url, [...result.documents.map((doc) => ({ ...doc, foundOn })), ...probed])
    })

    // Each page's documents in the order the pages were picked, whatever order they answered in.
    const found = pages.flatMap((link) => (deeper.has(link.url) ? [deeper.get(link.url) ?? []] : []))
    return { documents: mergeDocuments([opened.documents, own, ...found]), unopened: pages.length - found.length }
  } finally {
    clearTimeout(timer)
  }
}
