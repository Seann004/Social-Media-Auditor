import { randomUUID } from 'node:crypto'
import { dayOf } from './archive.js'
import { searchDocuments } from './deepSearch.js'
import { stableAddress, suggestDocument, type DocumentLink } from './documentLinks.js'
import type { FoundPdf } from './foundPdfRepository.js'
import { createFoundPdfs, followedUrl, isFollowed, needsAdmin, type News } from './foundPdfs.js'
import { knownSourceFor } from './knownSources.js'
import type {
  CheckStatus, DocumentStore, Frequency, GuidelineCheck, GuidelineInfo, GuidelineSource, GuidelineVersion, TrackingMode,
  TrackingRepository,
} from './repository.js'
import { judgeDocument, NEW_VERSION_SHARE } from './sameDocument.js'
import { TrackingError, UnlikeUploadError } from './trackingError.js'
import type { Comparison, PdfText } from './types.js'
import { createVersionShelf, type NewDocument, type ReadDocument } from './versionShelf.js'
import { createVisitor, type Found, type Look } from './visit.js'
import { UPLOAD_HINT, WebsiteError, type WebsiteProblem } from './download.js'
import type { FromArchive, WebReader } from './webDocument.js'

export { TrackingError } from './trackingError.js'

export interface TrackRequest {
  url: string
  mode: TrackingMode
  /** link mode: which of the page's documents to follow. */
  documentUrl?: string
  frequency: Frequency
}

export interface UploadRequest {
  bytes: Buffer
  fileName: string
  label: string | null
  /** 'oldest' for an edition from before the ones already saved. */
  placement?: 'newest' | 'oldest'
  /** Also when it does not look like the saved versions. */
  anyway?: boolean
}

export interface TrackingState {
  source: GuidelineSource | null
  versions: GuidelineVersion[]
  checks: GuidelineCheck[]
}

export interface GuidelineOverview {
  guidelineId: string
  versionCount: number
  latestVersionNo: number | null
  latestLabel: string | null
  tracked: boolean
  url: string | null
  frequency: Frequency | null
  nextCheckAt: string | null
  lastStatus: CheckStatus | null
  lastDetail: string | null
  lastCheckedAt: string | null
  unreviewed: boolean
  /** How many found PDFs wait for an admin. */
  waitingPdfs: number
}

export type Preview =
  | ({ kind: 'pdf'; url: string; pageCount: number } & FromArchive)
  | ({ kind: 'page'; url: string; title: string; documents: DocumentLink[]; suggestedUrl: string | null; unopened: number } & FromArchive)
  | { kind: 'blocked'; url: string; problem: Exclude<WebsiteProblem, 'other'>; reason: string }

/** Something an admin has to look at: the website keeps the app out, or the checks keep failing. */
export interface Trouble {
  guidelineId: string
  url: string
  problem: 'refused' | 'failing'
  reason: string
}

/** Told as it happens. The check never waits for them. */
export interface TrackerEvents {
  /** An edition that follows another one was saved. */
  newVersion(version: GuidelineVersion): void
  trouble(trouble: Trouble): void
  /** A check found PDFs that an admin has to decide on. */
  foundPdfs?(news: FoundNews): void
}

/** The new finds of one check, as told to the admins. */
export interface FoundNews {
  guidelineId: string
  count: number
  best: Pick<FoundPdf, 'label' | 'share' | 'flag'> & Partial<Pick<FoundPdf, 'backShare'>>
  foundAt: string
}

export interface Tracker {
  /** The library's guidelines. */
  guidelines(): Promise<GuidelineInfo[]>
  overview(): Promise<GuidelineOverview[]>
  state(guidelineId: string): Promise<TrackingState>
  preview(guidelineId: string, url: string): Promise<Preview>
  /** Tracks an address whose first check works. Throws, and saves nothing, when it does not. */
  track(guidelineId: string, request: TrackRequest, userId: string | null): Promise<GuidelineCheck>
  /** Opens an address for a guideline that does not exist yet. */
  previewNew(name: string, url: string): Promise<Preview>
  /** Makes a new, empty library guideline once its address works, and tracks that address. */
  trackNew(name: string, request: TrackRequest, userId: string): Promise<{ guidelineId: string; check: GuidelineCheck }>
  /** Makes a new, empty library guideline with an uploaded PDF as its version 1. No website is tracked. */
  createFromUpload(name: string, request: Pick<UploadRequest, 'bytes' | 'fileName' | 'label'>, userId: string): Promise<{ guidelineId: string; version: GuidelineVersion }>
  /** Counts from the last check. Refused while a check runs, which would write its own next time. */
  setFrequency(guidelineId: string, frequency: Frequency): Promise<void>
  untrack(guidelineId: string): Promise<void>
  /** Every PDF the checks found besides the tracked one. */
  foundPdfs(guidelineId: string): Promise<(FoundPdf & { isFollowed: boolean })[]>
  /** Downloads a found PDF again and saves it: as the newest version, which is followed from then on, or as an earlier one. */
  useFound(guidelineId: string, foundId: string, as: 'newest' | 'oldest', userId: string | null): Promise<GuidelineVersion>
  /** "Not this document": it is not offered again. */
  dismissFound(guidelineId: string, foundId: string): Promise<void>
  bringBackFound(guidelineId: string, foundId: string): Promise<void>
  check(guidelineId: string, trigger: GuidelineCheck['trigger']): Promise<GuidelineCheck>
  /** Checks every guideline whose time has come, one after another. Returns how many it checked. */
  runDue(): Promise<number>
  upload(guidelineId: string, request: UploadRequest, userId: string | null): Promise<GuidelineVersion>
  editVersion(guidelineId: string, versionId: string, edit: { label?: string | null; reviewed?: boolean }): Promise<void>
  removeVersion(guidelineId: string, versionId: string): Promise<void>
  compare(guidelineId: string, beforeId: string, afterId: string): Promise<Comparison & { before: GuidelineVersion; after: GuidelineVersion }>
  file(guidelineId: string, versionId: string): Promise<{ version: GuidelineVersion; bytes: Buffer }>
  textOf(guidelineId: string, versionId: string): Promise<PdfText>
  /** Removes everything kept for a guideline that was deleted. */
  forget(guidelineId: string): Promise<void>
}

export interface TrackerDeps {
  repo: TrackingRepository
  files: DocumentStore
  web: WebReader
  now?: () => Date
  events?: TrackerEvents
  /** Makes and removes library guidelines. Without it, no guideline is created here. */
  library?: GuidelineLibrary
  /** Refuses to delete a PDF that a checklist update works with. */
  pdfGuard?: { assertPdfFree(versionId: string): Promise<void> }
}

/** The library's own way to make an empty guideline, and to take it away again. */
export interface GuidelineLibrary {
  /** `url` is null for a guideline made from an uploaded PDF. */
  create(input: { name: string; url: string | null; userId: string | null }): Promise<string>
  remove(guidelineId: string): Promise<void>
}

export const MAX_NAME_CHARS = 200
const nameKey = (name: string): string => name.replace(/\s+/g, ' ').trim().toLowerCase()

const SHOWN_CHECKS = 20
const DAYS: Record<Exclude<Frequency, 'manual'>, number> = { daily: 1, weekly: 7, monthly: 30 }
const DAY_MS = 24 * 60 * 60 * 1000
/** A due check that was cut off, as by a restart, is done again after this long. Longer than any check takes. */
const HOLD_MS = 60 * 60 * 1000

const fileNameOf = (url: string, title: string | null): string => {
  const last = new URL(url).pathname.split('/').filter(Boolean).at(-1) ?? ''
  const name = (title ?? last).replace(/[^\p{L}\p{N} ._()-]+/gu, ' ').trim() || 'document'
  return /\.pdf$/i.test(name) ? name : `${name}.pdf`
}

/** Without version numbers: they change when an earlier edition is added. */
const FOUND: Readonly<Record<Exclude<CheckStatus, 'failed'>, string>> = {
  first_version: 'First version saved. Later checks are compared with it.',
  new_version: 'The document changed. A new version was saved.',
  unchanged: 'No change since the last version.',
}

/** An archive copy older than this says little about the website of today. */
const FRESH_MS = 30 * DAY_MS

const NO_ANSWER = 'The website did not answer'
const REFUSED = 'The website refused the automated visit'
const NOT_TRACKED = 'This guideline is not tracked.'
type Seen = Pick<Found, 'asOf' | 'because'>
/** What the visit that starts a tracking brought back. */
type FirstVisit = Awaited<ReturnType<ReturnType<typeof createVisitor>['first']>>

/** Adds that it was read in the Internet Archive, when it was. */
function withArchiveNote(text: string, { asOf, because }: Seen): string {
  if (asOf === null) return text
  return `${text} ${because === 'unreachable' ? NO_ANSWER : 'The website keeps automated visits out'}, so this is the Internet Archive copy of ${dayOf(asOf)}.`
}

const detailOf = (status: keyof typeof FOUND, seen: Seen): string => withArchiveNote(FOUND[status], seen)

const CHANGED_FILE_WAITS = 'A changed file waits for your decision.'
const SAVED_EARLIER = 'The file there now is saved as an earlier version.'
const TURNED_DOWN = 'The file there now is one that you deleted or turned down, so nothing was saved.'
const NEW_PDFS = 'Found new PDFs that wait for your decision.'
const THEY_WAIT = 'The PDFs that are there now wait for your decision.'

const STOPPED = 'Tracking was stopped during the check, so nothing was saved.'

function cleanName(name: string): string {
  const cleaned = name.replace(/\s+/g, ' ').trim()
  if (cleaned === '') throw new TrackingError(400, 'Give the guideline a name.')
  if (cleaned.length > MAX_NAME_CHARS) throw new TrackingError(400, `The name is too long: at most ${MAX_NAME_CHARS} characters.`)
  return cleaned
}

const archivedOn = ({ archivedAt, because }: FromArchive): FromArchive => (archivedAt === undefined ? {} : { archivedAt, because })

const reasonOf = (err: unknown): string => {
  if (err instanceof WebsiteError || err instanceof TrackingError) return err.message
  console.error('[guideline-tracking] A check failed:', err)
  return 'Something went wrong while checking. Try again later.'
}

export function createTracker({ repo, files, web, now = () => new Date(), events, library, pdfGuard }: TrackerDeps): Tracker {
  const shelf = createVersionShelf({ repo, files, now })
  const visitor = createVisitor({ web, shelf })
  const pdfs = createFoundPdfs({ repo, shelf, now, open: async (url) => (await visitor.openPdf(url)).document })
  const busy = new Set<string>()
  const isOld = (asOf: string): boolean => now().getTime() - new Date(asOf).getTime() > FRESH_MS

  const nextCheck = (frequency: Frequency, from = now()): string | null =>
    frequency === 'manual' ? null : new Date(from.getTime() + DAYS[frequency] * DAY_MS).toISOString()

  /** A failed check is not left for a week or a month: the website may only have been down for a moment. */
  const nextTry = (frequency: Frequency, waitMs: number | null = null): string | null =>
    waitMs !== null && frequency !== 'manual' ? new Date(now().getTime() + waitMs).toISOString() : nextCheck(frequency === 'manual' ? 'manual' : 'daily')

  /** One change to a guideline's versions at a time, so that two checks never save the same version twice. */
  async function alone<T>(guidelineId: string, work: () => Promise<T>): Promise<T> {
    if (busy.has(guidelineId)) throw new TrackingError(409, 'This guideline is being checked right now. Wait a moment and try again.')
    busy.add(guidelineId)
    try {
      return await work()
    } finally {
      busy.delete(guidelineId)
    }
  }

  function tell(what: (listener: TrackerEvents) => void): void {
    try {
      if (events) what(events)
    } catch (err) {
      console.error('[guideline-tracking] Could not pass on what happened:', err)
    }
  }

  /** The list of found PDFs is an extra: what an admin or a check came to do goes on without it. */
  async function quietly<T>(what: string, work: () => Promise<T>): Promise<T | null> {
    try {
      return await work()
    } catch (err) {
      console.error(`[guideline-tracking] Could not ${what}:`, err instanceof Error ? err.message : err)
      return null
    }
  }

  /** Saves a version and lets the rest of the app know, when it follows another one. */
  async function add(document: NewDocument): Promise<GuidelineVersion> {
    const version = await shelf.add(document)
    await quietly('take the saved PDF off the list', () => pdfs.saved(version.guidelineId, version.textHash))
    if (version.followedUpAt === null) tell((e) => e.newVersion(version))
    return version
  }

  /** Opens an address, and suggests the document on a page that fits one of the names. */
  async function open(guidelineName: string, url: string): Promise<Preview> {
    const known = knownSourceFor(guidelineName)
    const names = [guidelineName, known?.title, known?.listedAs].filter((name) => name !== undefined)
    try {
      const opened = await web.open(url)
      assertFresh({ asOf: opened.archivedAt ?? null, because: opened.because ?? null })
      if (opened.kind === 'pdf') return { kind: 'pdf', url: opened.url, pageCount: (await shelf.read(opened.bytes)).text.pageCount, ...archivedOn(opened) }
      const { documents, unopened } = await searchDocuments(web, opened, names)
      return { kind: 'page', url: opened.url, title: opened.title, documents, suggestedUrl: suggestDocument(documents, names)?.url ?? null, unopened, ...archivedOn(opened) }
    } catch (err) {
      if (!(err instanceof WebsiteError) || err.problem === 'other') throw err
      return { kind: 'blocked', url, problem: err.problem, reason: err.message }
    }
  }

  /** The first visit of an address to track, before anything is saved: an address that does not work is never tracked. */
  async function visit(request: TrackRequest): Promise<FirstVisit> {
    const visited = await visitor.first(request)
    assertFresh(visited.found)
    return visited
  }

  async function saveTracking(guidelineId: string, request: TrackRequest, { found, documents }: FirstVisit, userId: string | null): Promise<GuidelineCheck> {
    const { version, status, problem } = await shelve(guidelineId, found, userId).then(
      (kept) => ({ ...kept, problem: null }),
      (err: unknown) => {
        if (err instanceof WebsiteError) throw err
        // The address works, so it is tracked. This visit counts as a failed check, like any later one.
        return { version: null, status: 'failed' as const, problem: reasonOf(err) }
      },
    )
    const before = await repo.getSource(guidelineId)
    await repo.saveSource({
      guidelineId,
      url: request.url,
      mode: request.mode,
      documentUrl: found.documentUrl,
      documentLabel: found.documentLabel,
      knownUrls: found.knownUrls,
      frequency: request.frequency,
      nextCheckAt: status === 'failed' ? nextTry(request.frequency) : nextCheck(request.frequency),
      lastCheckedAt: null,
      lastStatus: null,
      lastDetail: null,
      possible: null,
      createdBy: userId,
    })
    await quietly('start the list of found PDFs', async () => {
      // Another page has other PDFs, and a single file or a page's text has none.
      if (before && (before.url !== request.url || before.mode !== request.mode)) await repo.removeFound(guidelineId, 'undecided')
      // The chosen PDF is tracked now: it waits no more.
      if (version) await pdfs.settle(guidelineId, found.url)
      const { documentUrl, documentLabel, knownUrls } = found
      if (documentUrl) await pdfs.start({ guidelineId, documentUrl, documentLabel, knownUrls, possible: null }, documents)
    })
    return record(guidelineId, 'manual', status, status === 'failed' ? problem : detailOf(status, found), version?.id ?? null)
  }

  /** Removes the tracking, versions and files kept for a guideline. */
  async function forgetAll(guidelineId: string): Promise<void> {
    await repo.deleteSource(guidelineId)
    await repo.removeFound(guidelineId, 'all')
    for (const version of await repo.listVersions(guidelineId)) await repo.deleteVersion(version.id)
    await files.removeAllOf(guidelineId)
  }

  /** Takes away a guideline made a moment ago, and whatever was saved for it. */
  async function undoNew(made: GuidelineLibrary, guidelineId: string): Promise<void> {
    try {
      await forgetAll(guidelineId)
      await made.remove(guidelineId)
    } catch (err) {
      console.error(`[guideline-tracking] The new guideline ${guidelineId} could not be removed again:`, err instanceof Error ? err.message : err)
    }
  }

  /** The name as it is saved. Refused when a guideline in the library has it already. */
  async function freeName(name: string): Promise<string> {
    const cleaned = cleanName(name)
    const taken = (await repo.listGuidelines()).find((g) => nameKey(g.guidelineName) === nameKey(cleaned))
    if (taken) throw new TrackingError(409, `A guideline called "${taken.guidelineName}" is already in the library.`)
    return cleaned
  }

  /** Makes a library guideline and saves its first version. Takes the guideline away again when that fails. */
  async function makeWith<T>(input: Parameters<GuidelineLibrary['create']>[0], made: GuidelineLibrary, save: (guidelineId: string) => Promise<T>): Promise<{ guidelineId: string; saved: T }> {
    const guidelineId = await made.create(input)
    try {
      return { guidelineId, saved: await alone(guidelineId, () => save(guidelineId)) }
    } catch (err) {
      await undoNew(made, guidelineId)
      throw err
    }
  }

  const addUpload = (guidelineId: string, document: ReadDocument, { fileName, label, placement = 'newest' }: UploadRequest, userId: string | null) =>
    add({ ...document, guidelineId, origin: 'upload', sourceUrl: null, fileName, label, createdBy: userId, reviewed: true, placement })

  async function guidelineOf(guidelineId: string) {
    const guideline = await repo.getGuideline(guidelineId)
    if (!guideline) throw new TrackingError(404, 'Guideline not found.')
    return guideline
  }

  async function versionOf(guidelineId: string, versionId: string): Promise<GuidelineVersion> {
    const version = (await repo.listVersions(guidelineId)).find((v) => v.id === versionId)
    if (!version) throw new TrackingError(404, 'This version does not exist any more.')
    return version
  }

  /** The first check has to show the website of today: an old copy says little about it. */
  function assertFresh({ asOf, because }: Seen): void {
    if (asOf === null || !isOld(asOf)) return
    throw new WebsiteError(`${because === 'unreachable' ? NO_ANSWER : REFUSED}, and its newest copy in the Internet Archive (${dayOf(asOf)}) is more than 30 days old. ${UPLOAD_HINT}`, because ?? 'refused')
  }

  async function assertNotSaved(guidelineId: string, textHash: string, among: 'all' | 'newest' = 'all'): Promise<void> {
    const versions = await repo.listVersions(guidelineId)
    const twin = (among === 'newest' ? versions.slice(0, 1) : versions).find((v) => v.textHash === textHash)
    if (twin) throw new TrackingError(409, `This document has the same text as version ${twin.versionNo}.`)
  }

  /** An upload that does not look like the saved versions is asked about first. */
  async function assertAlike(guidelineId: string, document: ReadDocument, placement: 'newest' | 'oldest'): Promise<void> {
    const versions = await repo.listVersions(guidelineId)
    if (versions.length === 0) return
    const shares = (await shelf.measure(versions))(document)
    // An older edition can be much shorter: then it is in the saved version, not the other way round.
    const share = placement === 'oldest' ? Math.max(shares.share, shares.backShare) : shares.share
    if (share < NEW_VERSION_SHARE) throw new UnlikeUploadError(`This PDF has only ${Math.round(share * 100)}% of the text of a saved version. It may be another document.`, share)
    if (placement === 'newest' && judgeDocument({ ...shares, isOlder: false }) === 'part') throw new UnlikeUploadError('The guideline is only a small part of this PDF. It may be a bigger file with other documents in it.', share)
  }

  /** An archive copy from before the newest version is an earlier edition, not a new one. */
  function assertNewer({ asOf, because }: Seen, newest: GuidelineVersion | undefined): void {
    if (asOf === null || !newest || asOf > (newest.archivedAt ?? newest.createdAt)) return
    throw new WebsiteError(`${because === 'unreachable' ? NO_ANSWER : REFUSED}, and its newest copy in the Internet Archive (${dayOf(asOf)}) is older than the latest version here. ${UPLOAD_HINT}`, because ?? 'refused')
  }

  /** The old copy says little about the website of today. A refusal will not go away, but one that did not answer may only have been down. */
  function tellOfOldCopy({ guidelineId, url, lastDetail }: GuidelineSource, { asOf, because }: Seen, reason: string): void {
    if (asOf === null || !isOld(asOf)) return
    if (because !== 'unreachable') tell((e) => e.trouble({ guidelineId, url, problem: 'refused', reason }))
    else if (lastDetail?.includes(NO_ANSWER)) tell((e) => e.trouble({ guidelineId, url, problem: 'failing', reason }))
  }

  type Shelved = { status: keyof typeof FOUND; version: GuidelineVersion | null; note: string | null; waits: boolean; news: News }
  const NO_NEWS: News = { count: 0, best: null }

  async function shelveChange(source: GuidelineSource, found: Found): Promise<Shelved> {
    const shelved = await judgeChange(source, found)
    // An old copy says nothing about the file of today.
    if (!shelved.waits && found.asOf === null) await quietly('close a changed file that is gone', () => pdfs.settle(source.guidelineId, found.url))
    return shelved
  }

  /** A changed file at the tracked address waits for an admin. Only the first version of a guideline is saved by itself. */
  async function judgeChange(source: GuidelineSource, found: Found): Promise<Shelved> {
    const { guidelineId } = source
    const versions = await repo.listVersions(guidelineId)
    const known = await savedTwin(versions, found)
    if (known) return { status: 'unchanged', version: known, note: null, waits: false, news: NO_NEWS }
    if (await pdfs.isTurnedDown(guidelineId, found.document.textHash)) return { status: 'unchanged', version: versions[0] ?? null, note: TURNED_DOWN, waits: false, news: NO_NEWS }
    const earlier = versions.find((v) => v.textHash === found.document.textHash)
    if (earlier && await pdfs.isUsed(guidelineId, found.url, earlier.textHash)) return { status: 'unchanged', version: earlier, note: SAVED_EARLIER, waits: false, news: NO_NEWS }
    assertNewer(found, versions[0])
    if (versions.length === 0) return { ...await save(guidelineId, found, null, versions), note: null, waits: false, news: NO_NEWS }
    const shares = (await shelf.measure(versions))(found.document)
    const link = { url: found.url, label: found.documentLabel || found.title || fileNameOf(found.url, null) }
    const { isNew, row } = await pdfs.hold(source, link, found.document, shares)
    return { status: 'unchanged', version: versions[0], note: withArchiveNote(CHANGED_FILE_WAITS, found), waits: true, news: isNew ? { count: 1, best: row } : NO_NEWS }
  }

  /** The saved version with this text: the website's own last one, or one uploaded by hand since. */
  async function savedTwin(versions: readonly GuidelineVersion[], found: Found): Promise<GuidelineVersion | null> {
    const last = versions.findIndex((v) => v.origin !== 'upload')
    // An archive copy can be of any earlier edition, so it is also looked up among all the versions.
    const twin = found.asOf === null ? undefined : versions.find((v) => v.textHash === found.document.textHash)
    for (const known of twin ? [twin] : last === -1 ? versions : versions.slice(0, last + 1)) {
      if (await shelf.isSame(found.document, known)) return known
    }
    return null
  }

  /** Saves the document that an admin chose to track, when it is new. */
  async function shelve(guidelineId: string, found: Found, userId: string | null): Promise<{ status: keyof typeof FOUND; version: GuidelineVersion }> {
    const versions = await repo.listVersions(guidelineId)
    const known = await savedTwin(versions, found)
    if (known) return { status: 'unchanged', version: known }
    assertNewer(found, versions[0])
    return save(guidelineId, found, userId, versions)
  }

  async function save(guidelineId: string, found: Found, userId: string | null, versions: readonly GuidelineVersion[]): Promise<{ status: 'first_version' | 'new_version'; version: GuidelineVersion }> {
    const version = await add({
      ...found.document,
      guidelineId,
      origin: found.archivedAt === null ? 'website' : 'archive',
      archivedAt: found.archivedAt,
      sourceUrl: found.url,
      fileName: fileNameOf(found.url, found.title),
      label: null,
      createdBy: userId,
      reviewed: versions.length === 0,
      placement: 'newest',
    })
    return { status: versions.length === 0 ? 'first_version' : 'new_version', version }
  }

  async function record(guidelineId: string, trigger: GuidelineCheck['trigger'], status: CheckStatus, detail: string | null, versionId: string | null): Promise<GuidelineCheck> {
    const check: GuidelineCheck = { id: randomUUID(), guidelineId, trigger, status, detail, versionId, checkedAt: now().toISOString() }
    await repo.addCheck(check)
    await repo.patchSource(guidelineId, { lastCheckedAt: check.checkedAt, lastStatus: status, lastDetail: detail })
    return check
  }

  /** The source can be gone by the time a slow website has answered. Nothing is saved for it then. */
  async function stillTracked(guidelineId: string): Promise<void> {
    if (!(await repo.getSource(guidelineId))) throw new TrackingError(409, STOPPED)
  }

  async function runCheck(source: GuidelineSource, trigger: GuidelineCheck['trigger']): Promise<GuidelineCheck> {
    const { guidelineId } = source
    let look: Look | null = null
    const followed = await (async (): Promise<Outcome> => {
      look = await visitor.look(source)
      const found = await look.follow()
      await stillTracked(guidelineId)
      return kept(source, found, await shelveChange(source, found))
    })().catch((err: unknown) => failed(source, err))
    await stillTracked(guidelineId)
    const noted = look === null ? NO_NEWS : await noteFound(source, look)
    const { knownUrls, ...followedNow } = followed.patch
    // PDFs that could not be listed are not "seen": the next check finds them again.
    await repo.patchSource(guidelineId, noted ? { ...followed.patch, possible: null } : followedNow)
    const news = noted ?? NO_NEWS
    const total: News = { count: followed.news.count + news.count, best: followed.news.best ?? news.best }
    if (total.best) tell((e) => e.foundPdfs?.({ guidelineId, count: total.count, best: total.best!, foundAt: now().toISOString() }))
    const detail = [followed.detail, news.count === 0 ? null : followed.status === 'failed' ? THEY_WAIT : NEW_PDFS].filter(Boolean).join(' ')
    return record(guidelineId, trigger, followed.status, detail, followed.versionId)
  }

  type Outcome = { status: CheckStatus; detail: string; versionId: string | null; news: News; patch: Partial<GuidelineSource> }

  function kept(source: GuidelineSource, found: Found, { status, version, note, news }: Shelved): Outcome {
    // An old copy of the page can list an older document than the one being followed by now.
    const followedNow = found.asOf !== null && status === 'unchanged' ? {} : { documentUrl: found.documentUrl, documentLabel: found.documentLabel }
    const detail = note ?? detailOf(status, found)
    tellOfOldCopy(source, found, detail)
    return { status, detail, versionId: version?.id ?? null, news, patch: { ...followedNow, knownUrls: found.knownUrls, nextCheckAt: nextCheck(source.frequency) } }
  }

  async function failed(source: GuidelineSource, err: unknown): Promise<Outcome> {
    const { guidelineId, url } = source
    await stillTracked(guidelineId)
    const reason = reasonOf(err)
    const failedBefore = source.lastStatus === 'failed'
    const waitMs = err instanceof WebsiteError && !failedBefore ? err.waitMs : null
    const refused = err instanceof WebsiteError && err.problem === 'refused'
    // One bad moment of a website, or of the archive, is not worth a message.
    if ((refused && waitMs === null) || failedBefore) tell((e) => e.trouble({ guidelineId, url, problem: refused ? 'refused' : 'failing', reason }))
    return { status: 'failed', detail: reason, versionId: null, news: NO_NEWS, patch: { nextCheckAt: nextTry(source.frequency, waitMs) } }
  }

  /** Null when the list could not be saved. */
  const noteFound = async (source: GuidelineSource, { documents, replacement }: Look): Promise<News | null> =>
    documents.length === 0 ? NO_NEWS : quietly('list the found PDFs', () => pdfs.note({ source, documents, replacement }))

  /** A page that is tracked as a page is printed again. Everything else that was found is a PDF. */
  async function openFound(source: GuidelineSource | null, url: string): Promise<Pick<Found, 'document' | 'archivedAt'> & { title: string | null }> {
    const isPage = source?.mode === 'page' && stableAddress(source.url) === stableAddress(url)
    return isPage ? visitor.openAddress(url, 'page') : { ...await visitor.openPdf(url), title: null }
  }

  /** With the followed version gone, the address of the newest one that came from the website is followed again. */
  async function followRemaining(source: GuidelineSource | null, gone: GuidelineVersion): Promise<void> {
    const isAt = (url: string | null, other: string | null) => url !== null && other !== null && stableAddress(url) === stableAddress(other)
    if (source?.mode !== 'link' || !isAt(gone.sourceUrl, source.documentUrl)) return
    const next = (await repo.listVersions(source.guidelineId)).find((v) => v.origin !== 'upload' && v.sourceUrl !== null)
    if (!next || isAt(next.sourceUrl, source.documentUrl)) return
    const listed = (await repo.listFound(source.guidelineId)).find((row) => isAt(row.url, next.sourceUrl))
    await repo.patchSource(source.guidelineId, { documentUrl: next.sourceUrl, documentLabel: listed?.label || next.fileName.replace(/\.pdf$/i, '') })
  }

  /** Two servers can share one database: only the one that takes hold of a due check does it. */
  async function runIfOurs(source: GuidelineSource): Promise<boolean> {
    const until = new Date(now().getTime() + HOLD_MS).toISOString()
    if (!(await repo.claim(source, until))) return false
    await runCheck(source, 'schedule')
    return true
  }

  return {
    guidelines: repo.listGuidelines,

    async overview() {
      const [sources, versions, waiting] = await Promise.all([repo.listSources(), repo.listAllVersions(), repo.listWaitingFound()])
      const ids = [...new Set([...sources, ...versions].map((x) => x.guidelineId))]
      return ids.map((guidelineId) => {
        const source = sources.find((s) => s.guidelineId === guidelineId)
        const own = versions.filter((v) => v.guidelineId === guidelineId)
        return {
          guidelineId,
          versionCount: own.length,
          latestVersionNo: own[0]?.versionNo ?? null,
          latestLabel: own[0]?.label ?? null,
          tracked: source !== undefined,
          url: source?.url ?? null,
          frequency: source?.frequency ?? null,
          nextCheckAt: source?.nextCheckAt ?? null,
          lastStatus: source?.lastStatus ?? null,
          lastDetail: source?.lastDetail ?? null,
          lastCheckedAt: source?.lastCheckedAt ?? null,
          unreviewed: own.some((v) => v.reviewedAt === null),
          waitingPdfs: source ? waiting.filter((row) => row.guidelineId === guidelineId && needsAdmin(row, source)).length : 0,
        }
      })
    },

    async state(guidelineId) {
      const [source, versions, checks] = await Promise.all([repo.getSource(guidelineId), repo.listVersions(guidelineId), repo.listChecks(guidelineId, SHOWN_CHECKS)])
      return { source, versions, checks }
    },

    async preview(guidelineId, url) {
      const { guidelineName } = await guidelineOf(guidelineId)
      return open(guidelineName, url)
    },

    previewNew: (name, url) => open(cleanName(name), url),

    async track(guidelineId, request, userId) {
      await guidelineOf(guidelineId)
      return alone(guidelineId, async () => saveTracking(guidelineId, request, await visit(request), userId))
    },

    async trackNew(name, request, userId) {
      if (!library) throw new TrackingError(503, 'Guidelines cannot be created here.')
      const cleaned = await freeName(name)
      // Visited before the guideline is made, so that an address that does not work leaves nothing behind.
      const visited = await visit(request)
      const { guidelineId, saved } = await makeWith({ name: cleaned, url: request.url, userId }, library, (id) => saveTracking(id, request, visited, userId))
      return { guidelineId, check: saved }
    },

    async createFromUpload(name, request, userId) {
      if (!library) throw new TrackingError(503, 'Guidelines cannot be created here.')
      const cleaned = await freeName(name)
      // Read before the guideline is made, so that a file that is no PDF leaves nothing behind.
      const document = await shelf.read(request.bytes)
      const { guidelineId, saved } = await makeWith({ name: cleaned, url: null, userId }, library, (id) => addUpload(id, document, request, userId))
      return { guidelineId, version: saved }
    },

    async setFrequency(guidelineId, frequency) {
      await guidelineOf(guidelineId)
      await alone(guidelineId, async () => {
        const source = await repo.getSource(guidelineId)
        if (!source) throw new TrackingError(409, NOT_TRACKED)
        const planned = source.lastCheckedAt === null ? now().toISOString() : nextCheck(frequency, new Date(source.lastCheckedAt))
        const today = now().toISOString()
        await repo.patchSource(guidelineId, { frequency, nextCheckAt: frequency === 'manual' ? null : planned !== null && planned > today ? planned : today })
      })
    },

    async untrack(guidelineId) {
      await repo.deleteSource(guidelineId)
      await quietly('clear the list of found PDFs', () => repo.removeFound(guidelineId, 'undecided'))
    },

    async foundPdfs(guidelineId) {
      await guidelineOf(guidelineId)
      const source = await repo.getSource(guidelineId)
      return (await pdfs.list(guidelineId)).map((row) => ({ ...row, isFollowed: isFollowed(row, source) }))
    },

    useFound: (guidelineId, foundId, as, userId) => alone(guidelineId, async () => {
      const row = await pdfs.get(guidelineId, foundId)
      const source = await repo.getSource(guidelineId)
      const { document, archivedAt, title } = await openFound(source, row.url)
      // The website can go back to an earlier edition: that text is saved, but it is the new version again. An archive copy does not show that.
      await assertNotSaved(guidelineId, document.textHash, as === 'newest' && archivedAt === null ? 'newest' : 'all')
      const version = await add({
        ...document, guidelineId, origin: archivedAt === null ? 'website' : 'archive', archivedAt, sourceUrl: row.url,
        fileName: fileNameOf(row.url, title), label: null, createdBy: userId, reviewed: true, placement: as,
      })
      // Also when the file changed since the check that read it.
      await repo.patchFound(row.id, { status: 'used', textHash: document.textHash, decidedAt: now().toISOString() })
      if (as === 'newest' && source?.mode === 'link') {
        await quietly('keep the address that was followed', () => pdfs.leave(source))
        await repo.patchSource(guidelineId, { documentUrl: row.url, documentLabel: row.label })
      }
      return version
    }),

    dismissFound: (guidelineId, foundId) => pdfs.dismiss(guidelineId, foundId),
    bringBackFound: (guidelineId, foundId) => pdfs.bringBack(guidelineId, foundId),

    async check(guidelineId, trigger) {
      return alone(guidelineId, async () => {
        const source = await repo.getSource(guidelineId)
        if (!source) throw new TrackingError(409, `${NOT_TRACKED} Add its web address first.`)
        return runCheck(source, trigger)
      })
    },

    async runDue() {
      let checked = 0
      for (const source of await repo.listDue(now().toISOString())) {
        if (busy.has(source.guidelineId)) continue
        try {
          if (await alone(source.guidelineId, () => runIfOurs(source))) checked += 1
        } catch (err) {
          console.error(`[guideline-tracking] The scheduled check of ${source.guidelineId} was not finished:`, err instanceof Error ? err.message : err)
        }
      }
      return checked
    },

    async upload(guidelineId, request, userId) {
      await guidelineOf(guidelineId)
      return alone(guidelineId, async () => {
        const document = await shelf.read(request.bytes)
        await assertNotSaved(guidelineId, document.textHash)
        if (!request.anyway) await assertAlike(guidelineId, document, request.placement ?? 'newest')
        return addUpload(guidelineId, document, request, userId)
      })
    },

    async editVersion(guidelineId, versionId, edit) {
      await versionOf(guidelineId, versionId)
      await repo.patchVersion(versionId, {
        ...(edit.label === undefined ? {} : { label: edit.label }),
        ...(edit.reviewed === undefined ? {} : { reviewedAt: edit.reviewed ? now().toISOString() : null }),
      })
    },

    async removeVersion(guidelineId, versionId) {
      await alone(guidelineId, async () => {
        const version = await versionOf(guidelineId, versionId)
        await pdfGuard?.assertPdfFree(version.id)
        const source = await repo.getSource(guidelineId)
        const versions = await repo.listVersions(guidelineId)
        const isSavedLater = versions.slice(0, versions.findIndex((v) => v.id === versionId)).some((v) => v.textHash === version.textHash)
        if (!isSavedLater) await quietly('remember that the version was deleted', () => pdfs.turnDown(version, source && followedUrl(source)))
        await shelf.remove(version)
        await quietly('follow the version before it again', () => followRemaining(source, version))
      })
    },

    async compare(guidelineId, beforeId, afterId) {
      const [before, after] = [await versionOf(guidelineId, beforeId), await versionOf(guidelineId, afterId)]
      return { before, after, ...(await shelf.compare(before, after)) }
    },

    async textOf(guidelineId, versionId) {
      return shelf.textOf(await versionOf(guidelineId, versionId))
    },

    async file(guidelineId, versionId) {
      const version = await versionOf(guidelineId, versionId)
      return { version, bytes: await files.read(version.storagePath) }
    },

    forget: (guidelineId) => forgetAll(guidelineId),
  }
}
