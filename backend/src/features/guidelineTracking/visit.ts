import { searchDocuments } from './deepSearch.js'
import { rankDocuments, stableAddress, type DocumentLink } from './documentLinks.js'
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

/** What a visit to a tracked address shows, before the tracked document itself is opened. */
export interface Look {
  /** The page's PDFs besides the tracked one, the most alike name first. None when the address is the document. */
  documents: readonly DocumentLink[]
  replacement: DocumentLink | null
  /** Opens the tracked document. Throws when the page does not link to it any more. */
  follow(): Promise<Found>
}

export interface Visitor {
  /** Visits a tracked source again. */
  look(source: Followed): Promise<Look>
  /** The visit that starts the tracking. The admin chose the document, so it is not searched for. */
  first(request: { url: string; mode: TrackingMode; documentUrl?: string }): Promise<{ found: Found; documents: readonly DocumentLink[] }>
  /** Opens the tracked address itself, as a PDF or as a page to print. */
  openAddress(url: string, mode: Exclude<TrackingMode, 'link'>): Promise<Found>
  /** Opens an address that must give a PDF. */
  openPdf(url: string): Promise<Opened>
}

type Opened = Pick<Found, 'document' | 'archivedAt' | 'because'>

const GONE = 'The page no longer links to a document like the one being tracked. Check the page and set up tracking again.'

const oldest = (times: readonly (string | null | undefined)[]): string | null => times.filter((t): t is string => Boolean(t)).sort()[0] ?? null

export function createVisitor({ web, shelf }: { web: WebReader; shelf: Pick<VersionShelf, 'read'> }): Visitor {
  async function openPdf(url: string): Promise<Opened> {
    const opened = await web.open(url)
    if (opened.kind !== 'pdf') throw new TrackingError(422, 'This address opens a web page, not a PDF. Change the tracking and choose the document to follow.')
    return { document: await shelf.read(opened.bytes), archivedAt: opened.archivedAt ?? null, because: opened.because ?? null }
  }

  function linkedFound(picked: { url: string; label: string }, { document, archivedAt, because }: Opened, knownUrls: readonly string[], listed: FromArchive): Found {
    return {
      document, archivedAt, url: picked.url, title: null, documentUrl: picked.url, documentLabel: picked.label,
      knownUrls: [...new Set(knownUrls.map(stableAddress))], asOf: oldest([listed.archivedAt, archivedAt]), because: because ?? listed.because ?? null,
    }
  }

  const openLinked = async (picked: { url: string; label: string }, knownUrls: readonly string[], listed: FromArchive): Promise<Found> =>
    linkedFound(picked, await openPdf(picked.url), knownUrls, listed)

  async function lookAtPage({ url, documentUrl, documentLabel, knownUrls }: Followed & { documentUrl: string }): Promise<Look> {
    const opened = await web.open(url)
    if (opened.kind !== 'page') throw new TrackingError(422, 'This address now opens a PDF instead of a page that links to one.')
    const tracked = { url: documentUrl, label: documentLabel ?? '' }
    const { documents } = await searchDocuments(web, opened, [tracked.label])
    const { current, others, replacement } = rankDocuments(documents, tracked)
    // An old copy of the page says nothing about the links of today.
    const followed = current ?? (opened.archivedAt ? tracked : null)
    return {
      documents: others,
      replacement: followed ? null : replacement,
      follow: async () => {
        if (!followed) throw new TrackingError(422, GONE)
        return openLinked(followed, [...knownUrls, ...documents.map((d) => d.url)], opened)
      },
    }
  }

  async function openAddress(url: string, mode: Exclude<TrackingMode, 'link'>): Promise<Found> {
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
    openPdf,
    openAddress,

    async look(source) {
      const { url, mode, documentUrl } = source
      if (mode === 'link' && documentUrl) return lookAtPage({ ...source, documentUrl })
      return { documents: [], replacement: null, follow: () => openAddress(url, mode === 'page' ? 'page' : 'file') }
    },

    async first({ url, mode, documentUrl }) {
      if (mode !== 'link') return { found: await openAddress(url, mode), documents: [] }
      const opened = await web.open(url)
      if (opened.kind !== 'page' || !documentUrl) throw new TrackingError(422, 'The page does not link to that document. Look for the documents again.')
      const { documents } = await searchDocuments(web, opened, [])
      const wanted = stableAddress(documentUrl)
      const picked = documents.find((d) => stableAddress(d.url) === wanted)
      if (!picked) throw new TrackingError(422, 'The page does not link to that document. Look for the documents again.')
      return { found: await openLinked(picked, documents.map((d) => d.url), opened), documents: documents.filter((d) => d !== picked) }
    },
  }
}
