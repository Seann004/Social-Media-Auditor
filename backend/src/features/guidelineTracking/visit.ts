import { searchDocuments } from './deepSearch.js'
import { rankDocuments, stableAddress, type DocumentLink } from './documentLinks.js'
import type { GuidelineSource, TrackingMode } from './repository.js'
import { judgeShare } from './sameDocument.js'
import { TrackingError } from './trackingError.js'
import type { ReadDocument, VersionShelf } from './versionShelf.js'
import type { FromArchive, WebReader } from './webDocument.js'

/** What a visit brought back: the document, and where it was found. */
export interface Found {
  document: ReadDocument
  url: string
  title: string | null
  documentLabel: string | null
  documentUrl: string | null
  knownUrls: readonly string[]
  /** When the Internet Archive copied the document. Null when the website itself gave it. */
  archivedAt: string | null
  /** The day this shows the website as it was, when any of it came from the archive. Null: as it is now. */
  asOf: string | null
  /** What kept the app from the website itself, when asOf is set. */
  because: NonNullable<FromArchive['because']> | null
  /** A found PDF whose text is partly like the saved version, for an admin to decide on. */
  possible: { url: string; label: string; share: number } | null
  /** The names of found PDFs whose text is another document's. */
  leftOut: readonly string[]
}

/** How much of the saved version's text a document keeps, from 0 to 1. Without a saved version, every document passes. */
export type Judge = (document: ReadDocument) => Promise<number>

/** The most found PDFs a check opens: each takes a download. */
export const MAX_TRIED = 3

type Followed = Pick<GuidelineSource, 'url' | 'mode' | 'documentUrl' | 'documentLabel' | 'knownUrls'>

export interface Visitor {
  /** Visits a tracked source again. A new PDF found in link mode is followed only when the judge finds its text alike. */
  visit(source: Followed, judge?: Judge): Promise<Found>
  /** The visit that starts the tracking. The admin chose the document, so it is not searched for. */
  first(request: { url: string; mode: TrackingMode; documentUrl?: string }): Promise<Found>
}

const oldest = (times: readonly (string | null | undefined)[]): string | null => times.filter((t): t is string => Boolean(t)).sort()[0] ?? null

export function createVisitor({ web, shelf }: { web: WebReader; shelf: Pick<VersionShelf, 'read'> }): Visitor {
  async function openPdf(url: string): Promise<Pick<Found, 'document' | 'archivedAt' | 'because'>> {
    const opened = await web.open(url)
    if (opened.kind !== 'pdf') throw new TrackingError(422, 'This address opens a web page, not a PDF. Change the tracking and choose the document to follow.')
    return { document: await shelf.read(opened.bytes), archivedAt: opened.archivedAt ?? null, because: opened.because ?? null }
  }

  type Opened = Pick<Found, 'document' | 'archivedAt' | 'because'>

  function linkedFound(picked: { url: string; label: string }, { document, archivedAt, because }: Opened, knownUrls: readonly string[], listed: FromArchive): Found {
    return {
      document, archivedAt, url: picked.url, title: null, documentUrl: picked.url, documentLabel: picked.label, possible: null, leftOut: [],
      knownUrls: [...new Set(knownUrls.map(stableAddress))], asOf: oldest([listed.archivedAt, archivedAt]), because: because ?? listed.because ?? null,
    }
  }

  const openLinked = async (picked: { url: string; label: string }, knownUrls: readonly string[], listed: FromArchive): Promise<Found> =>
    linkedFound(picked, await openPdf(picked.url), knownUrls, listed)

  /** Opens the new PDFs, the most alike first, and returns the first whose text makes it the next edition. */
  async function tryCandidates(candidates: readonly DocumentLink[], judge: Judge) {
    let possible: Found['possible'] = null
    const leftOut: string[] = []
    const unopened: string[] = []
    for (const candidate of candidates.slice(0, MAX_TRIED)) {
      let opened: Opened
      try {
        opened = await openPdf(candidate.url)
      } catch {
        // Not seen, so that it is tried again next time.
        unopened.push(candidate.url)
        continue
      }
      const share = await judge(opened.document)
      const likeness = judgeShare(share)
      if (likeness === 'new_version') return { passed: { candidate, opened }, possible, leftOut, unopened }
      if (likeness === 'different') leftOut.push(candidate.label)
      else if (!possible || share > possible.share) possible = { url: candidate.url, label: candidate.label, share }
    }
    return { passed: null, possible, leftOut, unopened }
  }

  async function visit({ url, mode, documentUrl, documentLabel, knownUrls }: Followed, judge: Judge = async () => 1): Promise<Found> {
    if (mode === 'link' && documentUrl) {
      const opened = await web.open(url)
      if (opened.kind !== 'page') throw new TrackingError(422, 'This address now opens a PDF instead of a page that links to one.')
      const { documents } = await searchDocuments(web, opened, [documentLabel ?? ''])
      const { current, candidates } = rankDocuments(documents, { url: documentUrl, label: documentLabel ?? '' }, knownUrls)
      const tried = await tryCandidates(candidates, judge)
      const unopened = new Set(tried.unopened.map(stableAddress))
      const seen = [...knownUrls, ...documents.map((d) => d.url).filter((u) => !unopened.has(stableAddress(u)))]
      if (tried.passed) return linkedFound(tried.passed.candidate, tried.passed.opened, seen, opened)
      if (!current) throw new TrackingError(422, 'The page no longer links to a document like the one being tracked. Check the page and set up tracking again.')
      return { ...(await openLinked(current, seen, opened)), possible: tried.possible, leftOut: tried.leftOut }
    }
    const unlinked = { url, documentUrl: null, documentLabel: null, knownUrls: [], possible: null, leftOut: [] }
    if (mode === 'file') {
      const { document, archivedAt, because } = await openPdf(url)
      return { ...unlinked, document, archivedAt, because, asOf: archivedAt, title: null }
    }
    const printed = await web.printPage(url)
    const archivedAt = printed.archivedAt ?? null
    return { ...unlinked, document: await shelf.read(printed.bytes), archivedAt, because: printed.because ?? null, asOf: archivedAt, title: printed.title || null }
  }

  return {
    visit,
    async first({ url, mode, documentUrl }) {
      if (mode !== 'link') return visit({ url, mode, documentUrl: null, documentLabel: null, knownUrls: [] })
      const opened = await web.open(url)
      if (opened.kind !== 'page' || !documentUrl) throw new TrackingError(422, 'The page does not link to that document. Look for the documents again.')
      const { documents } = await searchDocuments(web, opened, [])
      const wanted = stableAddress(documentUrl)
      const picked = documents.find((d) => stableAddress(d.url) === wanted)
      if (!picked) throw new TrackingError(422, 'The page does not link to that document. Look for the documents again.')
      return openLinked(picked, documents.map((d) => d.url), opened)
    },
  }
}
