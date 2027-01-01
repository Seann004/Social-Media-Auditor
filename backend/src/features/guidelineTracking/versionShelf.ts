import { createHash, randomUUID } from 'node:crypto'
import { compareDocuments } from './compare.js'
import { plainText, readPdf, UnreadablePdfError } from './pdfText.js'
import { isSameLanguage, moreAlike, type Shares, sharesOf, wordsOf } from './sameDocument.js'
import type { ChangeCounts, DocumentStore, GuidelineVersion, TrackingRepository } from './repository.js'
import { TrackingError } from './trackingError.js'
import type { Comparison, PdfText } from './types.js'

/** A document that has been read, ready to be compared or saved. */
export interface ReadDocument {
  bytes: Buffer
  text: PdfText
  textHash: string
}

export interface NewDocument extends ReadDocument {
  guidelineId: string
  origin: GuidelineVersion['origin']
  sourceUrl: string | null
  archivedAt?: string | null
  fileName: string
  label: string | null
  createdBy: string | null
  /** False for a version that came from the website and waits for the admin to look at it. */
  reviewed: boolean
  placement: 'newest' | 'oldest'
}

/** How alike a document is to the most alike of some versions, and whether it is in the language of any of them. */
export type Measure = (document: ReadDocument) => Shares & { isSameLanguage: boolean }

export interface VersionShelf {
  read(bytes: Buffer): Promise<ReadDocument>
  /** True when the document says what the version says, however it is laid out. */
  isSame(document: ReadDocument, version: GuidelineVersion): Promise<boolean>
  /** Reads the versions once, to measure any number of documents. */
  measure(versions: readonly GuidelineVersion[]): Promise<Measure>
  add(document: NewDocument): Promise<GuidelineVersion>
  textOf(version: GuidelineVersion): Promise<PdfText>
  compare(before: GuidelineVersion, after: GuidelineVersion): Promise<Comparison>
  remove(version: GuidelineVersion): Promise<void>
}

/** A long document's text takes up to a hundred megabytes, and only the two being compared are needed. */
const KEPT_TEXTS = 3
const KEPT_COMPARISONS = 16
const KEEP_MS = 10 * 60 * 1000
const LABEL_LINES = 60
const MAX_FILE_NAME_CHARS = 200

/** Work after the change itself was saved: when it fails, the change still counts as done. */
async function afterwards(what: string, work: () => Promise<void>): Promise<void> {
  try {
    await work()
  } catch (err) {
    console.error(`[guideline-tracking] Could not ${what}:`, err instanceof Error ? err.message : err)
  }
}

/** Keeps the last few results of slow work, until none was asked for in a while. A failure is not kept. */
function remember<T>(limit: number) {
  const kept = new Map<string, Promise<T>>()
  let cleanup: NodeJS.Timeout | undefined
  const keepLonger = () => {
    clearTimeout(cleanup)
    cleanup = setTimeout(() => kept.clear(), KEEP_MS).unref()
  }
  return (key: string, make: () => Promise<T>): Promise<T> => {
    keepLonger()
    const known = kept.get(key)
    if (known) {
      kept.delete(key)
      kept.set(key, known)
      return known
    }
    const made = make()
    kept.set(key, made)
    made.catch(() => kept.delete(key))
    if (kept.size > limit) kept.delete(kept.keys().next().value as string)
    return made
  }
}

/** The version printed on the first pages. Called an edition here, because the versions of the history are numbered too. */
function printedLabel(text: PdfText): string | null {
  const opening = text.lines.slice(0, LABEL_LINES).map((l) => l.words.map((w) => w.text).join(' ')).join('\n')
  const found = /\bversion\s+(\d+(?:\.\d+)*)/i.exec(opening)
  return found ? `Edition ${found[1]}` : null
}

export function createVersionShelf(deps: { repo: TrackingRepository; files: DocumentStore; now: () => Date }): VersionShelf {
  const { repo, files, now } = deps
  const texts = remember<PdfText>(KEPT_TEXTS)
  const comparisons = remember<Comparison>(KEPT_COMPARISONS)

  const textOf = (version: GuidelineVersion) => texts(version.id, async () => readPdf(await files.read(version.storagePath)))
  const compare = (before: GuidelineVersion, after: GuidelineVersion) =>
    comparisons(`${before.id}|${after.id}`, async () => compareDocuments(await textOf(before), await textOf(after)))
  const countsBetween = async (before: GuidelineVersion | undefined, after: GuidelineVersion): Promise<ChangeCounts | null> =>
    before ? (await compare(before, after)).counts : null

  const recount = async (before: GuidelineVersion | undefined, after: GuidelineVersion) =>
    repo.patchVersion(after.id, { changeCounts: await countsBetween(before, after) })

  /** Makes room for an earlier edition: every version moves up one place, the newest first so that no number is used twice. */
  async function makeRoomAtStart(versions: readonly GuidelineVersion[]): Promise<void> {
    if (versions.at(-1)?.versionNo !== 1) return
    for (const v of versions) await repo.patchVersion(v.id, { versionNo: v.versionNo + 1 })
  }

  return {
    textOf,
    compare,

    async read(bytes) {
      try {
        const text = await readPdf(bytes)
        return { bytes, text, textHash: createHash('sha256').update(plainText(text)).digest('hex') }
      } catch (err) {
        if (err instanceof UnreadablePdfError) throw new TrackingError(400, err.message)
        throw err
      }
    },

    async isSame(document, version) {
      if (document.textHash === version.textHash) return true
      return (await compareDocuments(await textOf(version), document.text)).changes.length === 0
    },

    async measure(versions) {
      const saved: string[][] = []
      // One after another: a long text takes up to a hundred megabytes, its words far less.
      for (const version of versions) saved.push(wordsOf(await textOf(version)))
      return (document) => {
        const own = wordsOf(document.text)
        return {
          ...saved.map((words) => sharesOf(words, own)).reduce(moreAlike, { share: 0, backShare: 0 }),
          isSameLanguage: saved.some((words) => isSameLanguage(words, own)),
        }
      }
    },

    async add({ bytes, text, textHash, placement, reviewed, archivedAt = null, ...about }) {
      const id = randomUUID()
      const versions = await repo.listVersions(about.guidelineId)
      const oldest = placement === 'oldest' && versions.length > 0
      const version: GuidelineVersion = {
        ...about,
        id,
        archivedAt,
        versionNo: oldest ? 1 : (versions[0]?.versionNo ?? 0) + 1,
        label: about.label ?? printedLabel(text),
        fileName: about.fileName.slice(-MAX_FILE_NAME_CHARS),
        storagePath: `${about.guidelineId}/${id}.pdf`,
        textHash,
        pageCount: text.pageCount,
        fileSize: bytes.length,
        changeCounts: null,
        reviewedAt: reviewed ? now().toISOString() : null,
        // Only an edition that follows another one changes something.
        followedUpAt: versions.length === 0 || oldest ? now().toISOString() : null,
        createdAt: now().toISOString(),
      }
      await texts(id, async () => text)
      const saved = oldest ? version : { ...version, changeCounts: await countsBetween(versions[0], version) }
      await files.save(version.storagePath, bytes)
      try {
        if (oldest) await makeRoomAtStart(versions)
        await repo.insertVersion(saved)
      } catch (err) {
        await files.remove([version.storagePath]).catch(() => undefined)
        throw err
      }
      const next = oldest ? versions.at(-1) : undefined
      if (next) await afterwards('count the changes again', () => recount(saved, next))
      return saved
    },

    async remove(version) {
      const versions = await repo.listVersions(version.guidelineId)
      const at = versions.findIndex((v) => v.id === version.id)
      await repo.deleteVersion(version.id)
      await afterwards('remove the file', () => files.remove([version.storagePath]))
      const [newer, older] = [versions[at - 1], versions[at + 1]]
      if (newer) await afterwards('count the changes again', () => recount(older, newer))
    },
  }
}
