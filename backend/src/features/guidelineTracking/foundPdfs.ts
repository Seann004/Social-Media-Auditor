import { randomUUID } from 'node:crypto'
import { editionParts, isNamedAlike, isNewerByName, rankDocuments, stableAddress, type DocumentLink } from './documentLinks.js'
import { WebsiteError } from './download.js'
import type { FoundPdf, FoundPdfPatch, FoundPdfRepository } from './foundPdfRepository.js'
import type { GuidelineSource, GuidelineVersion } from './repository.js'
import { isOlderEdition, judgeDocument, type Likeness, type Shares } from './sameDocument.js'
import { TrackingError } from './trackingError.js'
import type { Measure, ReadDocument, VersionShelf } from './versionShelf.js'

/** The most PDFs one check opens, and for how long it goes on: each takes a download. The rest is read next time. */
const AT_A_CHECK: Limits = { most: 10, forMs: 60_000 }
/** The admin waits for the tracking to be saved. */
const AT_THE_START: Limits = { most: 5, forMs: 20_000 }
/** A PDF that did not open in this many checks is left alone. */
export const MAX_TRIES = 3

interface Limits {
  most: number
  forMs: number
}

/** What a check found that an admin has not heard of. `best` is the most alike of them. */
export interface News {
  count: number
  best: Pick<FoundPdf, 'label' | 'share' | 'backShare' | 'flag'> | null
}

type Link = Pick<DocumentLink, 'url' | 'label'>
type Followed = Pick<GuidelineSource, 'guidelineId' | 'documentUrl' | 'documentLabel' | 'knownUrls' | 'possible'>

export interface Seen {
  source: Followed
  /** The page's PDFs besides the tracked one, the most alike name first. */
  documents: readonly DocumentLink[]
  /** The one that seems to have taken the place of the tracked link. */
  replacement: Link | null
}

export interface FoundPdfs {
  list(guidelineId: string): Promise<FoundPdf[]>
  /** Lists what a page links to when its tracking starts, and reads the page's own PDFs that may be other editions. */
  start(source: Followed & { documentUrl: string }, documents: readonly DocumentLink[]): Promise<void>
  /** Lists what a check found, and reads the likely ones. */
  note(seen: Seen): Promise<News>
  /** Keeps the changed file at the tracked address for an admin. `isNew` the first time this text is seen. */
  hold(source: Followed, link: Link, document: ReadDocument, shares: Shares): Promise<{ isNew: boolean; row: Pick<FoundPdf, 'label' | 'share' | 'backShare' | 'flag'> }>
  /** Whether an admin turned this text down, or deleted its version. */
  isTurnedDown(guidelineId: string, textHash: string): Promise<boolean>
  /** Whether an admin saved this text from this address. Another text was there since when the website went back to it. */
  isUsed(guidelineId: string, url: string, textHash: string): Promise<boolean>
  /** A text became a version: it waits no more. */
  saved(guidelineId: string, textHash: string): Promise<void>
  /** The version of this text goes: the next check must not bring it back. `followed`: the address that is tracked. */
  turnDown(version: GuidelineVersion, followed: string | null): Promise<void>
  /** The tracked address has a known text again: a changed file that was there waits no more. */
  settle(guidelineId: string, url: string): Promise<void>
  /** Another address is followed from now on. Keeps this one with its name, for when that is undone. */
  leave(source: Followed): Promise<void>
  get(guidelineId: string, id: string): Promise<FoundPdf>
  dismiss(guidelineId: string, id: string): Promise<void>
  bringBack(guidelineId: string, id: string): Promise<void>
}

/** The PDFs that the tracked page itself links to, on the website of the tracked one: other editions are there. */
const ownOf = (documents: readonly DocumentLink[], documentUrl: string): DocumentLink[] => {
  const siteOf = (url: string) => new URL(url).host.replace(/^www\./, '')
  return documents.filter((doc) => !doc.foundOn && siteOf(doc.url) === siteOf(documentUrl))
}

const FLAG_ORDER: readonly (Likeness | null)[] = ['likely', 'older', 'part', 'unsure', 'different', null]
const sharedMost = ({ share, backShare }: { share: number | null; backShare: number | null }): number => Math.max(share ?? 0, backShare ?? 0)

/** The address of the document that is followed. */
export const followedUrl = ({ documentUrl, url }: Pick<GuidelineSource, 'documentUrl' | 'url'>): string => documentUrl ?? url

/** At the followed address, so it is about this guideline whatever it became. */
export const isFollowed = (row: Pick<FoundPdf, 'url'>, source: Pick<GuidelineSource, 'documentUrl' | 'url'> | null): boolean =>
  source !== null && stableAddress(row.url) === stableAddress(followedUrl(source))

/** Waits for an admin: it was read and may be this guideline, or it never opened. */
export const needsAdmin = (row: FoundPdf, source: Pick<GuidelineSource, 'documentUrl' | 'url'> | null = null): boolean =>
  row.status === 'waiting' && (row.readAt === null ? row.tries >= MAX_TRIES : row.flag !== 'different' || isFollowed(row, source))

export function mostAlikeFirst<T extends Pick<FoundPdf, 'flag' | 'share'> & { backShare?: number | null }>(rows: readonly T[]): T[] {
  const most = (row: T) => sharedMost({ share: row.share, backShare: row.backShare ?? null })
  return [...rows].sort((a, b) => FLAG_ORDER.indexOf(a.flag) - FLAG_ORDER.indexOf(b.flag) || most(b) - most(a))
}

export interface FoundPdfsDeps {
  repo: FoundPdfRepository & { listVersions(guidelineId: string): Promise<GuidelineVersion[]> }
  shelf: Pick<VersionShelf, 'measure'>
  /** Opens an address that must give a PDF, and reads it. */
  open(url: string): Promise<ReadDocument>
  now: () => Date
}

export function createFoundPdfs({ repo, shelf, open, now }: FoundPdfsDeps): FoundPdfs {
  const stamp = () => now().toISOString()

  const newRow = (guidelineId: string, { url, label }: Link, over: Partial<FoundPdf> = {}): FoundPdf => ({
    id: randomUUID(), guidelineId, url, label, share: null, backShare: null, flag: null, textHash: null, turnedDown: [], problem: null, tries: 0,
    status: 'waiting', foundAt: stamp(), readAt: null, decidedAt: null, ...over,
  })

  const rowAt = (rows: readonly FoundPdf[], url: string) => rows.find((row) => stableAddress(row.url) === stableAddress(url))

  const withText = (texts: readonly string[], textHash: string | null): string[] => [...new Set([...texts, ...(textHash === null ? [] : [textHash])])]

  async function put(guidelineId: string, link: Link, patch: FoundPdfPatch): Promise<void> {
    const row = rowAt(await repo.listFound(guidelineId), link.url)
    if (row) await repo.patchFound(row.id, patch)
    else await repo.addFound([newRow(guidelineId, link, patch)])
  }

  /** What becomes of a PDF once its text is known: a text is offered once, and not when it is saved or turned down. */
  function statusFor(textHash: string, id: string, versions: readonly GuidelineVersion[], rows: readonly FoundPdf[]): FoundPdf['status'] {
    if (versions.some((v) => v.textHash === textHash)) return 'used'
    const twins = rows.filter((row) => row.id !== id && row.textHash === textHash)
    if (rows.some((row) => row.turnedDown.includes(textHash))) return 'dismissed'
    return twins.some((row) => row.status === 'waiting') ? 'seen_before' : 'waiting'
  }

  interface Reading {
    source: Followed
    replacement: Link | null
    versions: readonly GuidelineVersion[]
    measure: Measure
    rows: readonly FoundPdf[]
  }

  /** What only the link says: an earlier edition, or a later one, also when it took the place of the tracked link. */
  function namedAs(row: Link, { documentUrl, documentLabel }: Followed, replacement: Link | null): { isOlder: boolean; isNewer: boolean } {
    if (documentUrl === null) return { isOlder: false, isNewer: false }
    const tracked = { url: documentUrl, label: documentLabel ?? '' }
    const isInItsPlace = replacement !== null && stableAddress(replacement.url) === stableAddress(row.url) && !editionParts(row).isDraft
    return { isOlder: isOlderEdition(row, tracked), isNewer: isInItsPlace || isNewerByName(row, tracked) }
  }

  async function readOne(row: FoundPdf, { source, replacement, versions, measure, rows }: Reading): Promise<FoundPdf> {
    try {
      const document = await open(row.url)
      const { isSameLanguage, ...shares } = measure(document)
      const isCopy = shares.share === 1 && shares.backShare === 1
      const { isOlder, isNewer } = namedAs(row, source, replacement)
      return {
        ...row, ...shares, textHash: document.textHash, flag: judgeDocument({ ...shares, isOlder, mayBeRewritten: isNewer && isSameLanguage }), problem: null, readAt: stamp(),
        status: isCopy ? 'used' : statusFor(document.textHash, row.id, versions, rows),
      }
    } catch (err) {
      const isKnown = err instanceof WebsiteError || err instanceof TrackingError
      if (!isKnown) console.error(`[guideline-tracking] The found PDF ${row.url} could not be read:`, err instanceof Error ? err.message : err)
      return { ...row, tries: row.tries + 1, problem: isKnown ? err.message : 'It could not be read.' }
    }
  }

  /** Reads what waits and is still on the page, and saves each at once, so that a restart loses little. */
  async function readWaiting(source: Followed, documents: readonly Link[], replacement: Link | null, { most, forMs }: Limits): Promise<FoundPdf[]> {
    let rows: readonly FoundPdf[] = await repo.listFound(source.guidelineId)
    const waiting = documents
      .flatMap(({ url }) => rowAt(rows, url) ?? [])
      .filter((row) => row.status === 'waiting' && row.readAt === null && row.tries < MAX_TRIES)
      .sort((a, b) => a.tries - b.tries)
      .slice(0, most)
    if (waiting.length === 0) return []
    const versions = await repo.listVersions(source.guidelineId)
    // With nothing to compare with, each would look like a different document.
    if (versions.length === 0) return []
    const measure = await shelf.measure(versions)
    const until = now().getTime() + forMs
    const read: FoundPdf[] = []
    for (const row of waiting) {
      if (now().getTime() >= until) break
      const after = await readOne(row, { source, replacement, versions, measure, rows })
      const { id, guidelineId: _guideline, url: _url, status, ...patch } = after
      // An admin may have decided in the meantime: the status is only written when reading changed it.
      await repo.patchFound(id, status === row.status ? patch : { ...patch, status })
      rows = rows.map((r) => (r.id === id ? after : r))
      read.push(after)
    }
    return read
  }

  /** Reads what waits, and the page's own PDFs that were never read, as far as the limits allow. Returns what an admin should hear of. */
  async function readAll(source: Followed, documents: readonly DocumentLink[], replacement: Link | null, limits: Limits): Promise<FoundPdf[]> {
    const queued = await queueUnread(source, documents, limits)
    const read = await readWaiting(source, documents, replacement, limits)
    const tracked = { url: source.documentUrl ?? '', label: source.documentLabel ?? '' }
    // One that was on the page before and does not open is no news, unless its name says that it may be another edition.
    const isForAdmin = (row: FoundPdf) => row.readAt !== null || (row.tries >= MAX_TRIES && isNamedAlike(row, tracked))
    const rows = await repo.listFound(source.guidelineId)
    const silent = new Set(rows.filter((row) => queued.has(row.id) && row.status === 'waiting' && !isForAdmin(row)).map((row) => row.id))
    for (const id of silent) await repo.patchFound(id, { status: 'seen_before' })
    return read.filter((row) => !silent.has(row.id) && needsAdmin(row))
  }

  async function queueUnread({ guidelineId, documentUrl }: Followed, documents: readonly DocumentLink[], { most }: Limits): Promise<ReadonlySet<string>> {
    if (!documentUrl) return new Set()
    const rows = await repo.listFound(guidelineId)
    const isUnread = (row: FoundPdf | undefined, status: FoundPdf['status']) => row !== undefined && row.status === status && row.readAt === null && row.tries < MAX_TRIES
    const room = most - documents.filter(({ url }) => isUnread(rowAt(rows, url), 'waiting')).length
    const unread = ownOf(documents, documentUrl).flatMap(({ url }) => rowAt(rows, url) ?? []).filter((row) => isUnread(row, 'seen_before'))
    const queued = unread.slice(0, Math.max(0, room))
    for (const row of queued) await repo.patchFound(row.id, { status: 'waiting' })
    return new Set(queued.map((row) => row.id))
  }

  /** A text that waited at another address, which has something else by now, waits here instead. It was told already. */
  async function offerTwins(guidelineId: string, documents: readonly DocumentLink[]): Promise<void> {
    const saved = new Set((await repo.listVersions(guidelineId)).map((v) => v.textHash))
    const rows = await repo.listFound(guidelineId)
    const closed = new Set([...saved, ...rows.flatMap((row) => row.turnedDown), ...rows.filter((row) => row.status === 'waiting').map((row) => row.textHash)])
    for (const row of documents.flatMap(({ url }) => rowAt(rows, url) ?? [])) {
      if (row.status !== 'seen_before' || row.readAt === null || row.textHash === null || closed.has(row.textHash)) continue
      closed.add(row.textHash)
      await repo.patchFound(row.id, { status: 'waiting' })
    }
  }

  async function get(guidelineId: string, id: string): Promise<FoundPdf> {
    const row = (await repo.listFound(guidelineId)).find((r) => r.id === id)
    if (!row) throw new TrackingError(404, 'This PDF does not exist in the list any more. Reload the page.')
    return row
  }

  return {
    get,
    list: repo.listFound,

    async start(source, documents) {
      const { guidelineId, documentUrl, documentLabel } = source
      const ranked = rankDocuments(documents, { url: documentUrl, label: documentLabel ?? '' }).others
      await repo.addFound(documents.map((doc) => newRow(guidelineId, doc, { status: 'seen_before' })))
      await readAll(source, ranked, null, AT_THE_START)
    },

    async note({ source, documents, replacement }) {
      const { guidelineId, knownUrls, possible } = source
      const rows = await repo.listFound(guidelineId)
      const offered = new Set([possible?.url, replacement?.url].flatMap((url) => (url ? [stableAddress(url)] : [])))
      const known = new Set(knownUrls.map(stableAddress).filter((url) => !offered.has(url)))
      const fresh = documents.filter(({ url }) => !rowAt(rows, url))
      await repo.addFound(fresh.map((link) => newRow(guidelineId, link, known.has(stableAddress(link.url)) ? { status: 'seen_before' } : {})))
      const again = replacement && rowAt(rows, replacement.url)
      const isTurnedDown = again?.textHash && rows.some((row) => row.turnedDown.includes(again.textHash!))
      if (again?.status === 'seen_before' && !isTurnedDown) await repo.patchFound(again.id, { status: 'waiting' })
      await offerTwins(guidelineId, documents)
      const news = mostAlikeFirst(await readAll(source, documents, replacement, AT_A_CHECK))
      const [best] = news.map(({ label, share, backShare, flag }) => ({ label, share, backShare, flag }))
      return { count: news.length, best: best ?? null }
    },

    async hold({ guidelineId }, link, { textHash }, { share, backShare }) {
      const rows = await repo.listFound(guidelineId)
      const row = rowAt(rows, link.url)
      const flag = judgeDocument({ share, backShare, isOlder: false })
      const isWaiting = row?.textHash === textHash && row.status === 'waiting'
      // The same text at another link was told already. It waits once: at the address that is followed.
      const twins = rows.filter((other) => other.id !== row?.id && other.status === 'waiting' && other.textHash === textHash)
      for (const twin of twins) await repo.patchFound(twin.id, { status: 'seen_before' })
      const isNew = !isWaiting && twins.length === 0
      if (!isWaiting) await put(guidelineId, link, { share, backShare, flag, textHash, label: link.label, status: 'waiting', problem: null, readAt: stamp(), decidedAt: null })
      return { isNew, row: { label: link.label, share, backShare, flag } }
    },

    async isTurnedDown(guidelineId, textHash) {
      return (await repo.listFound(guidelineId)).some((row) => row.turnedDown.includes(textHash))
    },

    async isUsed(guidelineId, url, textHash) {
      const row = rowAt(await repo.listFound(guidelineId), url)
      return row?.status === 'used' && row.textHash === textHash
    },

    async saved(guidelineId, textHash) {
      for (const row of await repo.listFound(guidelineId)) {
        if (row.textHash === textHash && row.status !== 'used') await repo.patchFound(row.id, { status: 'used', decidedAt: stamp() })
      }
    },

    async turnDown({ guidelineId, textHash, sourceUrl, fileName }, followed) {
      const rows = await repo.listFound(guidelineId)
      const own = rows.filter((row) => row.textHash === textHash)
      for (const row of own) await repo.patchFound(row.id, { status: 'dismissed', turnedDown: withText(row.turnedDown, textHash), decidedAt: stamp() })
      const url = sourceUrl ?? followed
      if (own.length > 0 || !url) return
      const row = rowAt(rows, url)
      const turnedDown = withText(row?.turnedDown ?? [], textHash)
      // Another file that waits at this address goes on waiting.
      if (row?.status === 'waiting') await repo.patchFound(row.id, { turnedDown })
      else await put(guidelineId, { url, label: fileName }, { textHash, turnedDown, status: 'dismissed', readAt: stamp(), decidedAt: stamp() })
    },

    async settle(guidelineId, url) {
      const row = rowAt(await repo.listFound(guidelineId), url)
      if (row?.status === 'waiting') await repo.patchFound(row.id, { status: 'seen_before' })
    },

    async leave({ guidelineId, documentUrl, documentLabel }) {
      if (documentUrl && !rowAt(await repo.listFound(guidelineId), documentUrl)) await repo.addFound([newRow(guidelineId, { url: documentUrl, label: documentLabel ?? '' }, { status: 'used', readAt: stamp() })])
    },

    async dismiss(guidelineId, id) {
      const row = await get(guidelineId, id)
      if (row.status === 'used') throw new TrackingError(409, 'This PDF is a saved version. Delete that version instead.')
      await repo.patchFound(id, { status: 'dismissed', turnedDown: withText(row.turnedDown, row.textHash), decidedAt: stamp() })
    },

    async bringBack(guidelineId, id) {
      const row = await get(guidelineId, id)
      if (row.status === 'used') throw new TrackingError(409, 'This PDF is a saved version already.')
      for (const other of await repo.listFound(guidelineId)) {
        if (row.textHash && other.turnedDown.includes(row.textHash)) await repo.patchFound(other.id, { turnedDown: other.turnedDown.filter((text) => text !== row.textHash) })
      }
      await repo.patchFound(id, { status: 'waiting', decidedAt: null })
    },
  }
}
