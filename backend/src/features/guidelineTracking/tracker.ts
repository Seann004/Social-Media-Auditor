import { randomUUID } from 'node:crypto'
import { dayOf } from './archive.js'
import { searchDocuments } from './deepSearch.js'
import { suggestDocument, type DocumentLink } from './documentLinks.js'
import { knownSourceFor } from './knownSources.js'
import type {
  CheckStatus, DocumentStore, Frequency, GuidelineCheck, GuidelineInfo, GuidelineSource, GuidelineVersion, PossibleVersion as Waiting, TrackingMode,
  TrackingRepository,
} from './repository.js'
import { TrackingError } from './trackingError.js'
import type { Comparison } from './types.js'
import { createVersionShelf, type NewDocument } from './versionShelf.js'
import { createVisitor, type Found } from './visit.js'
import { UPLOAD_HINT, WebsiteError } from './download.js'
import type { FromArchive, WebReader } from './webDocument.js'

export { TrackingError } from './trackingError.js'

export interface TrackRequest {
  url: string
  mode: TrackingMode
  /** link mode: which of the page's documents to follow. */
  documentUrl?: string
  frequency: Frequency
  /** Also tracks a website that keeps the app out, for the reminders to look there by hand. */
  evenIfBlocked?: boolean
}

export interface UploadRequest {
  bytes: Buffer
  fileName: string
  label: string | null
  /** 'oldest' for an edition from before the ones already saved. */
  placement?: 'newest' | 'oldest'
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
  /** A found PDF that may be the next edition, waiting for an admin. */
  possible: Waiting | null
}

export type Preview =
  | ({ kind: 'pdf'; url: string; pageCount: number } & FromArchive)
  | ({ kind: 'page'; url: string; title: string; documents: DocumentLink[]; suggestedUrl: string | null; unopened: number } & FromArchive)
  | { kind: 'blocked'; url: string; reason: string }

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
  /** A check found a PDF whose text is only partly like the saved version. */
  possibleVersion?(possible: PossibleVersion): void
}

/** A possible new version, as told to the admins. */
export type PossibleVersion = Waiting & { guidelineId: string }

export interface Tracker {
  /** The library's guidelines. */
  guidelines(): Promise<GuidelineInfo[]>
  overview(): Promise<GuidelineOverview[]>
  state(guidelineId: string): Promise<TrackingState>
  preview(guidelineId: string, url: string): Promise<Preview>
  track(guidelineId: string, request: TrackRequest, userId: string | null): Promise<GuidelineCheck>
  /** Opens an address for a guideline that does not exist yet. `key` remembers a refusal until it is tracked. */
  previewNew(name: string, url: string, key: string): Promise<Preview>
  /** Makes a new, empty library guideline once its address works, and tracks that address. */
  trackNew(name: string, request: TrackRequest, userId: string): Promise<{ guidelineId: string; check: GuidelineCheck }>
  untrack(guidelineId: string): Promise<void>
  /** The admin's "Not this one": forgets the possible new version. Its PDF stays seen, so it is not raised again. */
  dismissPossible(guidelineId: string): Promise<void>
  check(guidelineId: string, trigger: GuidelineCheck['trigger']): Promise<GuidelineCheck>
  /** Checks every guideline whose time has come, one after another. Returns how many it checked. */
  runDue(): Promise<number>
  upload(guidelineId: string, request: UploadRequest, userId: string | null): Promise<GuidelineVersion>
  editVersion(guidelineId: string, versionId: string, edit: { label?: string | null; reviewed?: boolean }): Promise<void>
  removeVersion(guidelineId: string, versionId: string): Promise<void>
  compare(guidelineId: string, beforeId: string, afterId: string): Promise<Comparison & { before: GuidelineVersion; after: GuidelineVersion }>
  file(guidelineId: string, versionId: string): Promise<{ version: GuidelineVersion; bytes: Buffer }>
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
}

/** The library's own way to make an empty guideline, and to take it away again. */
export interface GuidelineLibrary {
  create(input: { name: string; url: string; userId: string | null }): Promise<string>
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
/** An admin who reads that a website refuses, and tracks it anyway, does so within this time. */
const REFUSAL_HOLDS_MS = 10 * 60 * 1000

const NO_ANSWER = 'The website did not answer'
type Seen = Pick<Found, 'asOf' | 'because'>

function detailOf(status: keyof typeof FOUND, { asOf, because }: Seen): string {
  if (asOf === null) return FOUND[status]
  return `${FOUND[status]} ${because === 'unreachable' ? NO_ANSWER : 'The website keeps automated visits out'}, so this is the Internet Archive copy of ${dayOf(asOf)}.`
}

const POSSIBLE = 'Found a possible new version. Look at it on the Websites page.'
const leftOutText = (label: string): string => `Found "${label}", but its text is not this guideline's, so it was left out.`

/** What the check found besides the document it followed. */
const withFindings = (detail: string, { possible, leftOut }: Pick<Found, 'possible' | 'leftOut'>): string =>
  [detail, ...leftOut.map(leftOutText), ...(possible ? [POSSIBLE] : [])].join(' ')

const STOPPED = 'Tracking was stopped during the check, so nothing was saved.'

function cleanName(name: string): string {
  const cleaned = name.replace(/\s+/g, ' ').trim()
  if (cleaned === '') throw new TrackingError(400, 'Give the guideline a name.')
  if (cleaned.length > MAX_NAME_CHARS) throw new TrackingError(400, `The name is too long: at most ${MAX_NAME_CHARS} characters.`)
  return cleaned
}

const isBlocked = (err: unknown): err is WebsiteError => err instanceof WebsiteError && err.problem !== 'other'
const archivedOn = ({ archivedAt, because }: FromArchive): FromArchive => (archivedAt === undefined ? {} : { archivedAt, because })

const reasonOf = (err: unknown): string => {
  if (err instanceof WebsiteError || err instanceof TrackingError) return err.message
  console.error('[guideline-tracking] A check failed:', err)
  return 'Something went wrong while checking. Try again later.'
}

export function createTracker({ repo, files, web, now = () => new Date(), events, library }: TrackerDeps): Tracker {
  const shelf = createVersionShelf({ repo, files, now })
  const visitor = createVisitor({ web, shelf })
  const busy = new Set<string>()
  /** The last refusal that an admin was shown, by guideline. */
  const refusals = new Map<string, { url: string; err: WebsiteError; at: number }>()

  /** A website that refused a moment ago is not asked again, only to save that it refuses. */
  function takeRefusal(guidelineId: string, url: string): WebsiteError | null {
    const last = refusals.get(guidelineId)
    refusals.delete(guidelineId)
    return last && last.url === url && now().getTime() - last.at < REFUSAL_HOLDS_MS ? last.err : null
  }

  const nextCheck = (frequency: Frequency): string | null =>
    frequency === 'manual' ? null : new Date(now().getTime() + DAYS[frequency] * DAY_MS).toISOString()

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

  /** Saves a version and lets the rest of the app know, when it follows another one. */
  async function add(document: NewDocument): Promise<GuidelineVersion> {
    const version = await shelf.add(document)
    if (version.followedUpAt === null) tell((e) => e.newVersion(version))
    return version
  }

  /** Opens an address, and suggests the document on a page that fits one of the names. */
  async function open(guidelineName: string, key: string, url: string): Promise<Preview> {
    const known = knownSourceFor(guidelineName)
    const names = [guidelineName, known?.title, known?.listedAs].filter((name) => name !== undefined)
    try {
      const opened = await web.open(url)
      if (opened.kind === 'pdf') return { kind: 'pdf', url: opened.url, pageCount: (await shelf.read(opened.bytes)).text.pageCount, ...archivedOn(opened) }
      const { documents, unopened } = await searchDocuments(web, opened, names)
      return { kind: 'page', url: opened.url, title: opened.title, documents, suggestedUrl: suggestDocument(documents, names)?.url ?? null, unopened, ...archivedOn(opened) }
    } catch (err) {
      if (!isBlocked(err)) throw err
      refusals.set(key, { url, err, at: now().getTime() })
      return { kind: 'blocked', url, reason: err.message }
    }
  }

  /** The first visit of an address to track: what it found, or why the website refused. */
  async function visit(key: string, request: TrackRequest): Promise<Found | WebsiteError> {
    // Visited before anything is saved, so that an address that does not work is never tracked.
    const refused = request.evenIfBlocked ? takeRefusal(key, request.url) : null
    return refused ?? await visitor.first(request).catch((err: unknown) => {
      if (request.evenIfBlocked && isBlocked(err)) return err
      throw err
    })
  }

  async function saveTracking(guidelineId: string, request: TrackRequest, visited: Found | WebsiteError, userId: string | null): Promise<GuidelineCheck> {
    const blocked = visited instanceof WebsiteError ? visited : null
    const found = visited instanceof WebsiteError ? null : visited
    const before = found ? null : await repo.getSource(guidelineId)
    const isSame = before?.url === request.url && before.documentUrl === (request.documentUrl ?? null)
    const known = found ?? (isSame ? before : null)
    await repo.saveSource({
      guidelineId,
      url: request.url,
      mode: request.mode,
      documentUrl: found?.documentUrl ?? request.documentUrl ?? null,
      documentLabel: known?.documentLabel ?? null,
      knownUrls: known?.knownUrls ?? [],
      frequency: request.frequency,
      nextCheckAt: blocked ? nextTry(request.frequency, blocked.waitMs) : nextCheck(request.frequency),
      lastCheckedAt: null,
      lastStatus: null,
      lastDetail: null,
      possible: null,
      createdBy: userId,
    })
    if (!found) return record(guidelineId, 'manual', 'failed', blocked?.message ?? null, null)
    try {
      const { status, version } = await shelve(guidelineId, found, userId)
      return await record(guidelineId, 'manual', status, detailOf(status, found), version.id)
    } catch (err) {
      // The address works, so it is tracked. This visit counts as a failed check, like any later one.
      await repo.patchSource(guidelineId, { nextCheckAt: nextTry(request.frequency) })
      return record(guidelineId, 'manual', 'failed', reasonOf(err), null)
    }
  }

  /** Removes the tracking, versions and files kept for a guideline. */
  async function forgetAll(guidelineId: string): Promise<void> {
    await repo.deleteSource(guidelineId)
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

  /** An archive copy from before the newest version is an earlier edition, not a new one. */
  function assertNewer({ asOf, because }: Seen, newest: GuidelineVersion | undefined): void {
    if (asOf === null || !newest || asOf > (newest.archivedAt ?? newest.createdAt)) return
    throw new WebsiteError(`${because === 'unreachable' ? NO_ANSWER : 'The website refused the automated visit'}, and its newest copy in the Internet Archive (${dayOf(asOf)}) is older than the latest version here. ${UPLOAD_HINT}`, because ?? 'refused')
  }

  /** The old copy says little about the website of today. A refusal will not go away, but one that did not answer may only have been down. */
  function tellOfOldCopy({ guidelineId, url, lastDetail }: GuidelineSource, { asOf, because }: Seen, reason: string): void {
    if (asOf === null || now().getTime() - new Date(asOf).getTime() <= FRESH_MS) return
    if (because !== 'unreachable') tell((e) => e.trouble({ guidelineId, url, problem: 'refused', reason }))
    else if (lastDetail?.includes(NO_ANSWER)) tell((e) => e.trouble({ guidelineId, url, problem: 'failing', reason }))
  }

  /** Saves what was found if it is new: compared with the website's own last version, and with what was uploaded by hand since. */
  async function shelve(guidelineId: string, found: Found, userId: string | null): Promise<{ status: keyof typeof FOUND; version: GuidelineVersion }> {
    const versions = await repo.listVersions(guidelineId)
    const last = versions.findIndex((v) => v.origin !== 'upload')
    // An archive copy can be of any earlier edition, so it is also looked up among all the versions.
    const twin = found.asOf === null ? undefined : versions.find((v) => v.textHash === found.document.textHash)
    for (const known of twin ? [twin] : last === -1 ? versions : versions.slice(0, last + 1)) {
      if (await shelf.isSame(found.document, known)) return { status: 'unchanged', version: known }
    }
    assertNewer(found, versions[0])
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
    const { guidelineId, url } = source
    try {
      const latest = (await repo.listVersions(guidelineId))[0]
      const found = await visitor.visit(source, latest ? (document) => shelf.share(document, latest) : undefined)
      await stillTracked(guidelineId)
      const { status, version } = await shelve(guidelineId, found, null)
      // An old copy of the page can list an older document than the one being followed by now.
      const followed = found.asOf !== null && status === 'unchanged' ? {} : { documentUrl: found.documentUrl, documentLabel: found.documentLabel }
      const waiting = waitingAfter(source, found, status)
      await repo.patchSource(guidelineId, { ...followed, ...waiting, knownUrls: found.knownUrls, nextCheckAt: nextCheck(source.frequency) })
      const detail = withFindings(detailOf(status, found), found)
      tellOfOldCopy(source, found, detail)
      return await record(guidelineId, trigger, status, detail, version.id)
    } catch (err) {
      await stillTracked(guidelineId)
      const reason = reasonOf(err)
      const failedBefore = source.lastStatus === 'failed'
      const waitMs = err instanceof WebsiteError && !failedBefore ? err.waitMs : null
      await repo.patchSource(guidelineId, { nextCheckAt: nextTry(source.frequency, waitMs) })
      const refused = err instanceof WebsiteError && err.problem === 'refused'
      // One bad moment of a website, or of the archive, is not worth a message.
      if ((refused && waitMs === null) || failedBefore) tell((e) => e.trouble({ guidelineId, url, problem: refused ? 'refused' : 'failing', reason }))
      return record(guidelineId, trigger, 'failed', reason, null)
    }
  }

  /** The possible new version to keep after a check: a newer find replaces it, a new version saved ends it. */
  function waitingAfter(source: GuidelineSource, found: Found, status: CheckStatus): { possible?: Waiting | null } {
    if (status === 'new_version' || status === 'first_version') return { possible: null }
    if (!found.possible) return {}
    const possible: Waiting = { ...found.possible, foundAt: now().toISOString() }
    if (source.possible?.url !== possible.url) tell((e) => e.possibleVersion?.({ ...possible, guidelineId: source.guidelineId }))
    return { possible }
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
      const [sources, versions] = [await repo.listSources(), await repo.listAllVersions()]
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
          possible: source?.possible ?? null,
        }
      })
    },

    async state(guidelineId) {
      const [source, versions, checks] = await Promise.all([repo.getSource(guidelineId), repo.listVersions(guidelineId), repo.listChecks(guidelineId, SHOWN_CHECKS)])
      return { source, versions, checks }
    },

    async preview(guidelineId, url) {
      const { guidelineName } = await guidelineOf(guidelineId)
      return open(guidelineName, guidelineId, url)
    },

    previewNew: (name, url, key) => open(cleanName(name), key, url),

    async track(guidelineId, request, userId) {
      await guidelineOf(guidelineId)
      return alone(guidelineId, async () => saveTracking(guidelineId, request, await visit(guidelineId, request), userId))
    },

    async trackNew(name, request, userId) {
      if (!library) throw new TrackingError(503, 'Guidelines cannot be created here.')
      const cleaned = cleanName(name)
      const taken = (await repo.listGuidelines()).find((g) => nameKey(g.guidelineName) === nameKey(cleaned))
      if (taken) throw new TrackingError(409, `A guideline called "${taken.guidelineName}" is already in the library.`)
      // Visited before the guideline is made, so that an address that does not work leaves nothing behind.
      const visited = await visit(`new:${userId}`, request)
      const guidelineId = await library.create({ name: cleaned, url: request.url, userId })
      try {
        return { guidelineId, check: await alone(guidelineId, () => saveTracking(guidelineId, request, visited, userId)) }
      } catch (err) {
        await undoNew(library, guidelineId)
        throw err
      }
    },

    untrack: (guidelineId) => repo.deleteSource(guidelineId),

    async dismissPossible(guidelineId) {
      await guidelineOf(guidelineId)
      if (!(await repo.getSource(guidelineId))) throw new TrackingError(409, 'This guideline is not tracked.')
      await repo.patchSource(guidelineId, { possible: null })
    },

    async check(guidelineId, trigger) {
      const source = await repo.getSource(guidelineId)
      if (!source) throw new TrackingError(409, 'This guideline is not tracked. Add its web address first.')
      return alone(guidelineId, () => runCheck(source, trigger))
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
        const twin = (await repo.listVersions(guidelineId)).find((v) => v.textHash === document.textHash)
        if (twin) throw new TrackingError(409, `This document has the same text as version ${twin.versionNo}.`)
        return add({
          ...document,
          guidelineId,
          origin: 'upload',
          sourceUrl: null,
          fileName: request.fileName,
          label: request.label,
          createdBy: userId,
          reviewed: true,
          placement: request.placement ?? 'newest',
        })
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
      await alone(guidelineId, async () => shelf.remove(await versionOf(guidelineId, versionId)))
    },

    async compare(guidelineId, beforeId, afterId) {
      const [before, after] = [await versionOf(guidelineId, beforeId), await versionOf(guidelineId, afterId)]
      return { before, after, ...(await shelf.compare(before, after)) }
    },

    async file(guidelineId, versionId) {
      const version = await versionOf(guidelineId, versionId)
      return { version, bytes: await files.read(version.storagePath) }
    },

    forget: (guidelineId) => forgetAll(guidelineId),
  }
}
