import { isIP } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import type { UrlGuard } from '../evidence/urlGuard.js'
import { PAGE_TIMEOUT_MS } from './config.js'
import { download, UPLOAD_HINT, WebsiteError } from './download.js'
import type { FromArchive, WebReader } from './webDocument.js'

export interface ArchiveCopy {
  /** The copy's own address in the archive. */
  url: string
  /** When the archive made it. */
  takenAt: string
}

export interface Archive {
  /** The newest copy of an address, or null when there is none. */
  latest(url: string): Promise<ArchiveCopy | null>
  /** Reads a copy, at the pace the archive allows. */
  read<T>(visit: () => Promise<T>): Promise<T>
}

export interface ArchiveOptions {
  guard: () => UrlGuard
  origin?: string
  timeoutMs?: number
  wait?: (ms: number) => Promise<unknown>
  now?: () => number
}

export const INTERNET_ARCHIVE = 'https://web.archive.org'
const MAX_ANSWER_BYTES = 1024 * 1024
/** The archive is a free public service that turns away visitors in a hurry. */
const PAUSE_MS = 5_000
const MAX_WAIT_MS = 120_000
const MAX_TRIES = 3
/** Busy or down: worth another try soon, unlike a website that keeps the app out. */
const TRY_AGAIN_MS = 60 * 60 * 1000
const WRAPPED = /^\/web\/\d{4,14}(?:[a-z]{2}_)?\/(https?:\/\/?.+)$/i

/** The address inside an archive address (…/web/<time>/<address>). Any other address is returned as it is. */
export function unwrapArchived(url: string): string {
  if (!URL.canParse(url)) return url
  const { pathname, search, hash } = new URL(url)
  const inside = WRAPPED.exec(pathname)?.[1]
  return inside ? `${inside.replace(/^(https?:\/)(?!\/)/i, '$1/')}${search}${hash}` : url
}

/** 1 December 2026 */
export const dayOf = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

/** 20261101093000 as an ISO time. */
function timeOf(stamp: string): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(stamp)
  return m && `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.000Z`
}

/** One visit after another with a pause in between, and again after the wait the archive asks for. */
function createPace({ wait = sleep, now = Date.now }: Pick<ArchiveOptions, 'wait' | 'now'>): Archive['read'] {
  let last = -Infinity
  let queue: Promise<unknown> = Promise.resolve()

  async function visitWhenReady<T>(visit: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      const early = last + PAUSE_MS - now()
      if (early > 0) await wait(early)
      try {
        return await visit()
      } catch (err) {
        const asked = err instanceof WebsiteError ? err.waitMs : null
        if (asked === null || asked > MAX_WAIT_MS || attempt === MAX_TRIES) throw err
        await wait(asked)
      } finally {
        last = now()
      }
    }
  }
  return (visit) => {
    const mine = queue.then(() => visitWhenReady(visit))
    queue = mine.catch(() => undefined)
    return mine
  }
}

/** The Internet Archive's public copies, found through its own search interface. */
export function createArchive(options: ArchiveOptions): Archive {
  const origin = options.origin ?? INTERNET_ARCHIVE
  const read = createPace(options)
  return {
    read,
    async latest(url) {
      // The public archive has no copy of it, and need not hear of it.
      if (origin === INTERNET_ARCHIVE && isLocal(url)) return null
      const query = `url=${encodeURIComponent(url)}&output=json&fl=timestamp,original&filter=statuscode:200&limit=-1`
      const { body } = await read(() => download(`${origin}/cdx/search/cdx?${query}`, options.guard(), MAX_ANSWER_BYTES, options.timeoutMs ?? PAGE_TIMEOUT_MS))
      const rows: unknown = body.length === 0 ? [] : JSON.parse(body.toString('utf8'))
      // The first row holds the names of the columns.
      const row: unknown = Array.isArray(rows) ? rows.slice(1).at(-1) : undefined
      if (!Array.isArray(row) || typeof row[0] !== 'string' || typeof row[1] !== 'string') return null
      const takenAt = timeOf(row[0])
      // "if_" is the copy without the archive's own toolbar.
      return takenAt === null ? null : { url: `${origin}/web/${row[0]}if_/${row[1]}`, takenAt }
    },
  }
}

const SECRET_NAME = /token|sig(?:nature)?$|secret|password|auth|session|credential|expires|^key$|api.?key/i

/** A password or a signed link in an address is nobody else's business. */
const hasSecret = (url: string): boolean => {
  const { username, password, searchParams } = new URL(url)
  return username !== '' || password !== '' || [...searchParams.keys()].some((name) => SECRET_NAME.test(name))
}

/** A host that only exists on this network, as allowed with EVIDENCE_ALLOWED_PRIVATE_HOSTS. */
const isLocal = (url: string): boolean => {
  const { hostname } = new URL(url)
  return isIP(hostname.replace(/^\[|\]$/g, '')) !== 0 || !hostname.includes('.') || /\.(?:local|localhost|internal|lan|home|test)$/i.test(hostname)
}

/** Reads the newest public copy when a website refuses the visit or does not answer. The refusal itself is respected. */
export function withArchive(web: WebReader, archive: Archive): WebReader {
  async function fromArchive<T extends object>(url: string, err: unknown, read: (copyUrl: string) => Promise<T>): Promise<T & Required<FromArchive>> {
    if (!(err instanceof WebsiteError) || err.problem === 'other' || hasSecret(url)) throw err
    const { problem } = err
    const reason = err.message.replace(UPLOAD_HINT, '').trim()
    const because = (why: string, waitMs: number | null = null) => new WebsiteError(`${reason} ${why} ${UPLOAD_HINT}`, problem, waitMs)
    let copy: ArchiveCopy | null
    try {
      copy = await archive.latest(url)
    } catch (archiveErr) {
      console.error('[guideline-tracking] The Internet Archive could not be asked:', archiveErr instanceof Error ? archiveErr.message : archiveErr)
      throw because('The Internet Archive could not be reached either. Try again later.', TRY_AGAIN_MS)
    }
    if (!copy) throw because('The Internet Archive has no copy of it.')
    try {
      return { ...(await archive.read(() => read((copy as ArchiveCopy).url))), archivedAt: copy.takenAt, because: problem }
    } catch (archiveErr) {
      console.error('[guideline-tracking] The archive copy could not be read:', archiveErr instanceof Error ? archiveErr.message : archiveErr)
      const busy = archiveErr instanceof WebsiteError && archiveErr.waitMs !== null
      throw busy
        ? because(`The Internet Archive has a copy of ${dayOf(copy.takenAt)}, but it is turning automated visits away right now. Try again later.`, TRY_AGAIN_MS)
        : because('The copy in the Internet Archive could not be read.')
    }
  }

  return {
    open: (url) => web.open(url).catch((err: unknown) => fromArchive(url, err, (copyUrl) => web.open(copyUrl))),
    printPage: (url) => web.printPage(url).catch((err: unknown) => fromArchive(url, err, (copyUrl) => web.printPage(copyUrl))),
    // Asked of the website only: an archive copy says nothing about what the link gives today.
    ...(web.isPdfLink ? { isPdfLink: web.isPdfLink.bind(web) } : {}),
  }
}
