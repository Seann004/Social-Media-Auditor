import { isTimeoutError } from '../evidence/browser.js'
import type { UrlGuard } from '../evidence/urlGuard.js'
import { DOWNLOAD_LIMIT_MS, MAX_REDIRECT_HOPS, USER_AGENT } from './config.js'

/** refused: the website keeps automated visits out. unreachable: it did not answer, or only with an error of its own. */
export type WebsiteProblem = 'refused' | 'unreachable' | 'other'

/** The website could not be read. The message is written for the admin. */
export class WebsiteError extends Error {
  readonly problem: WebsiteProblem
  /** Set when a later try may well work, as after too many visits: how long to wait for it. */
  readonly waitMs: number | null

  constructor(message: string, problem: WebsiteProblem = 'other', waitMs: number | null = null) {
    super(message)
    this.name = 'WebsiteError'
    this.problem = problem
    this.waitMs = waitMs
  }
}

/** What an admin can do when a website keeps the app out. */
export const UPLOAD_HINT = 'You can download the document yourself and upload it here as a new version.'
const RETRY_WAIT_MS = 1_500

const TOO_MANY = 429
const DEFAULT_WAIT_MS = 30_000

function refusal({ status, headers }: Response): WebsiteError {
  const seconds = Number(headers.get('retry-after'))
  const waitMs = status !== TOO_MANY ? null : seconds > 0 ? seconds * 1000 : DEFAULT_WAIT_MS
  return new WebsiteError(`The website refused the automated visit (HTTP ${status}). ${UPLOAD_HINT}`, 'refused', waitMs)
}

function problemOf(response: Response): WebsiteError | null {
  if ([401, 403, TOO_MANY].includes(response.status)) return refusal(response)
  if (response.status >= 500) return new WebsiteError(`The website answered with an error (HTTP ${response.status}). Try again later.`, 'unreachable')
  if (!response.ok) return new WebsiteError(`The website answered with an error (HTTP ${response.status}). Check that the address is still right.`)
  return null
}

/** Aborts when nothing has arrived for a while. A large document from a slow website is fine as long as it keeps coming. */
function createPatience(timeoutMs: number): { signal: AbortSignal; renew: () => void; end: () => void } {
  const controller = new AbortController()
  const giveUp = () => controller.abort(new DOMException('Nothing arrived for a while.', 'TimeoutError'))
  let timer = setTimeout(giveUp, timeoutMs)
  return {
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(DOWNLOAD_LIMIT_MS)]),
    renew: () => {
      clearTimeout(timer)
      timer = setTimeout(giveUp, timeoutMs)
    },
    end: () => clearTimeout(timer),
  }
}

async function readBody(response: Response, maxBytes: number, onPart: () => void, upTo?: number): Promise<Buffer> {
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of response.body ?? []) {
    onPart()
    size += chunk.byteLength
    if (upTo !== undefined && size >= upTo) {
      chunks.push(chunk)
      // Leaving the loop cancels the rest of the answer.
      break
    }
    if (size > maxBytes) throw new WebsiteError(`The document is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.`)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function nextHop(response: Response, from: string): string | null {
  const location = response.headers.get('location')
  if (response.status < 300 || response.status >= 400 || !location) return null
  return URL.canParse(location, from) ? new URL(location, from).href : location
}

export interface Download {
  url: string
  type: string
  body: Buffer
}

/** Downloads an address, asking the guard before each redirect is followed. */
export async function download(startUrl: string, guard: UrlGuard, maxBytes: number, timeoutMs: number): Promise<Download> {
  const patience = createPatience(timeoutMs)
  try {
    return await follow(startUrl, guard, maxBytes, patience)
  } finally {
    patience.end()
  }
}

/** The first bytes an address gives, with the same guard on every redirect: enough to tell what it is. */
export async function downloadStart(startUrl: string, guard: UrlGuard, bytes: number, timeoutMs: number): Promise<Download> {
  const patience = createPatience(timeoutMs)
  try {
    return await follow(startUrl, guard, Number.POSITIVE_INFINITY, patience, bytes)
  } finally {
    patience.end()
  }
}

async function follow(startUrl: string, guard: UrlGuard, maxBytes: number, { signal, renew }: Pick<ReturnType<typeof createPatience>, 'signal' | 'renew'>, upTo?: number): Promise<Download> {
  let url = startUrl
  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
    const verdict = await guard.check(url)
    if (!verdict.allowed) throw new WebsiteError(`This address cannot be opened: ${verdict.reason}.`)
    const response = await fetch(url, { redirect: 'manual', signal, headers: { 'user-agent': USER_AGENT, accept: 'application/pdf,text/html;q=0.9,*/*;q=0.5' } })
    renew()
    const next = nextHop(response, url)
    if (next !== null) {
      await response.body?.cancel()
      url = next
      continue
    }
    const problem = problemOf(response)
    if (problem) {
      await response.body?.cancel()
      throw problem
    }
    return { url, type: response.headers.get('content-type') ?? '', body: await readBody(response, maxBytes, renew, upTo) }
  }
  throw new WebsiteError(`The address redirects more than ${MAX_REDIRECT_HOPS} times.`)
}

const timedOut = (err: unknown): boolean => isTimeoutError(err) || (err instanceof Error && err.name === 'TimeoutError')

/** `fetch` only says "fetch failed": what went wrong is in its cause. */
function technicalReason(err: unknown): unknown {
  if (!(err instanceof Error)) return err
  const cause = err.cause instanceof Error ? ` (${err.cause.name}: ${err.cause.message})` : ''
  return `${err.name}: ${err.message}${cause}`
}

/** Visits again once when the connection failed. An answer, also a refusal, is never asked for twice. */
export async function visitTwice<T>(visit: () => Promise<T>): Promise<T> {
  try {
    return await visit()
  } catch (err) {
    if (err instanceof WebsiteError || timedOut(err)) throw err
    console.warn('[guideline-tracking] The connection failed, trying once more:', technicalReason(err))
    await new Promise((resolve) => setTimeout(resolve, RETRY_WAIT_MS))
    return visit()
  }
}

export function asWebsiteError(err: unknown): WebsiteError {
  if (err instanceof WebsiteError) return err
  console.error('[guideline-tracking] A visit failed:', technicalReason(err))
  return new WebsiteError(timedOut(err) ? 'The website did not answer in time. Try again later.' : 'The website could not be reached. Try again later.', 'unreachable')
}
