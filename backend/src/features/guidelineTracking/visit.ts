import { searchDocuments } from './deepSearch.js'
import { pickDocument, stableAddress } from './documentLinks.js'
import type { GuidelineSource, TrackingMode } from './repository.js'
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
}

type Followed = Pick<GuidelineSource, 'url' | 'mode' | 'documentUrl' | 'documentLabel' | 'knownUrls'>

export interface Visitor {
  /** Visits a tracked source again. */
  visit(source: Followed): Promise<Found>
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

  async function openLinked(picked: { url: string; label: string }, knownUrls: readonly string[], listed: FromArchive): Promise<Found> {
    const { document, archivedAt, because } = await openPdf(picked.url)
    return {
      document, archivedAt, url: picked.url, title: null, documentUrl: picked.url, documentLabel: picked.label,
      knownUrls: [...new Set(knownUrls.map(stableAddress))], asOf: oldest([listed.archivedAt, archivedAt]), because: because ?? listed.because ?? null,
    }
  }

  async function visit({ url, mode, documentUrl, documentLabel, knownUrls }: Followed): Promise<Found> {
    if (mode === 'link' && documentUrl) {
      const opened = await web.open(url)
      if (opened.kind !== 'page') throw new TrackingError(422, 'This address now opens a PDF instead of a page that links to one.')
      const { documents } = await searchDocuments(web, opened, [documentLabel ?? ''])
      const picked = pickDocument(documents, { url: documentUrl, label: documentLabel ?? '' }, knownUrls)
      if (!picked) throw new TrackingError(422, 'The page no longer links to a document like the one being tracked. Check the page and set up tracking again.')
      return openLinked(picked, [...knownUrls, ...documents.map((d) => d.url)], opened)
    }
    const unlinked = { url, documentUrl: null, documentLabel: null, knownUrls: [] }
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
