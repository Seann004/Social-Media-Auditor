import type { Page } from 'playwright'
import { classifyAccess } from '../evidence/access.js'
import { createGuardedContext, getBrowser, gotoGuarded, withinTimeout, type GuardedNavigation } from '../evidence/browser.js'
import type { UrlGuard } from '../evidence/urlGuard.js'
import { unwrapArchived } from './archive.js'
import { MAX_DOCUMENT_BYTES, PAGE_TIMEOUT_MS } from './config.js'
import { findDocuments, type DocumentLink, type PageLink } from './documentLinks.js'
import { asWebsiteError, download, downloadStart, UPLOAD_HINT, visitTwice, WebsiteError } from './download.js'
import { looksLikePdf } from './pdfText.js'

export { WebsiteError } from './download.js'

/** Both absent when the website itself answered. */
export interface FromArchive {
  /** When the Internet Archive made this copy. */
  archivedAt?: string
  /** What kept the app from the website itself. */
  because?: 'refused' | 'unreachable'
}

export type OpenedUrl =
  | ({ kind: 'pdf'; url: string; bytes: Buffer } & FromArchive)
  | ({ kind: 'page'; url: string; title: string; documents: DocumentLink[]; links?: PageLink[] } & FromArchive)

export interface PrintedPage extends FromArchive {
  url: string
  title: string
  bytes: Buffer
}

export interface WebReader {
  /** Opens an address: either a PDF, or a web page with the PDFs it links to. */
  open(url: string): Promise<OpenedUrl>
  /** Saves the main text of a web page as a PDF, for a guideline that is published as a page. */
  printPage(url: string): Promise<PrintedPage>
  /** Whether a link gives a PDF, read from its first bytes only. Readers without it skip such links. */
  isPdfLink?(url: string): Promise<boolean>
}

export interface WebReaderOptions {
  /** A new guard per visit, so that a looked-up address is not trusted for long. */
  guard: () => UrlGuard
  maxBytes?: number
  /** Longest wait for a page, and for the next part of a document. */
  timeoutMs?: number
}

const PDF_MARGIN = '26mm'
/** Enough of an answer to see whether it is a PDF. */
const PDF_CHECK_BYTES = 64 * 1024
/** A page that hangs may never close. */
const CLOSE_TIMEOUT_MS = 10_000

interface PageFacts {
  title: string
  text: string
  hasPasswordField: boolean
  links: PageLink[]
}

// Sent as strings, not functions: esbuild's keepNames under tsx puts a helper into functions that the page does not have.
/** A link in a closed section has no innerText: its textContent still has the title, besides the words inside icons. */
const READ_FACTS = String.raw`(() => {
  const hiddenTitle = (a) => {
    const copy = a.cloneNode(true)
    copy.querySelectorAll('style, script, svg').forEach((el) => el.remove())
    return copy.textContent
  }
  const nameOf = (a) => ([a.innerText, a.getAttribute('aria-label'), a.title].find((name) => name && name.trim()) || hiddenTitle(a)).replace(/\s+/g, ' ').trim()
  return {
    title: document.title.trim(),
    text: document.body ? document.body.innerText : '',
    hasPasswordField: document.querySelector('input[type=password]') !== null,
    links: Array.from(document.querySelectorAll('a[href]'), (a) => ({ url: a.href, text: nameOf(a), inMain: a.closest('main, [role=main], article') !== null })),
  }
})()`

/** Leaves only the document itself: menus, banners and footers would show up as changes of the rules. */
const KEEP_MAIN_TEXT = String.raw`(() => {
  const size = (el) => (el.innerText || '').length
  const candidates = Array.from(document.querySelectorAll('main, [role=main], article'))
  const largest = candidates.reduce((best, el) => (best === null || size(el) > size(best) ? el : best), null)
  const keep = largest !== null && size(largest) >= 0.4 * size(document.body) ? largest : document.body
  const hide = (el) => el.style.setProperty('display', 'none', 'important')
  for (let el = keep; el !== document.body && el.parentElement; el = el.parentElement) {
    for (const sibling of el.parentElement.children) if (sibling !== el && !/^(STYLE|LINK|SCRIPT)$/.test(sibling.tagName)) hide(sibling)
  }
  document.querySelectorAll('nav, header:not(main header):not(article header), footer:not(main footer):not(article footer), aside, form, iframe, video, audio, dialog, [role=navigation], [role=banner], [role=contentinfo], [role=dialog], [aria-modal=true]').forEach((el) => { if (!el.contains(keep)) hide(el) })
  document.querySelectorAll('details').forEach((el) => { el.open = true })
  for (const el of document.querySelectorAll('body, body *')) {
    const style = getComputedStyle(el)
    if (style.position === 'fixed' || style.position === 'sticky') el.style.setProperty('position', 'static', 'important')
    if (el.contains(keep) || keep.contains(el)) {
      if (style.overflowY !== 'visible' && style.display !== 'inline') el.style.setProperty('overflow', 'visible', 'important')
      if (el.contains(keep)) { el.style.setProperty('height', 'auto', 'important'); el.style.setProperty('max-height', 'none', 'important') }
    }
  }
})()`

/** An archive copy is read for its words: its pictures and scripts would only be more visits to the archive. */
async function readSparingly(page: Page): Promise<void> {
  await page.route('**/*', (route) => (['document', 'stylesheet'].includes(route.request().resourceType()) ? route.fallback() : route.abort()))
}

/** Shows a page that was downloaded already, without any visit at all. */
async function gotoDownloaded(page: Page, url: string, html: Buffer, timeoutMs: number): Promise<GuardedNavigation> {
  await page.route('**/*', (route) => (route.request().url() === url ? route.fulfill({ body: html, contentType: 'text/html; charset=utf-8' }) : route.abort()))
  return { response: await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs }), finalUrl: url, blockedReason: null }
}

interface PageVisit {
  url: string
  guard: UrlGuard
  timeoutMs: number
  /** The page, when it was downloaded already. Used for archive copies only. */
  html?: Buffer
}

async function withPage<T>({ url, guard, timeoutMs, html }: PageVisit, work: (page: Page, finalUrl: string, facts: PageFacts) => Promise<T>): Promise<T> {
  const { context } = await createGuardedContext(await getBrowser(), guard)
  try {
    const page = await context.newPage()
    const isCopy = unwrapArchived(url) !== url
    if (isCopy && !html) await readSparingly(page)
    const { response, finalUrl, blockedReason } = isCopy && html ? await gotoDownloaded(page, url, html, timeoutMs) : await gotoGuarded(page, url, guard, timeoutMs)
    if (blockedReason !== null) throw new WebsiteError(`This page cannot be opened: ${blockedReason}`)
    const facts = (await withinTimeout(page.evaluate(READ_FACTS), timeoutMs, 'Reading the page')) as PageFacts
    const access = classifyAccess({ ...facts, httpStatus: response?.status() ?? null, finalUrl, timedOut: false, navigationError: false })
    if (access.status !== 'ok') throw new WebsiteError(`${access.detail} ${UPLOAD_HINT}`, access.status === 'error' ? 'other' : 'refused')
    return await withinTimeout(work(page, finalUrl, facts), timeoutMs, 'Saving the page')
  } finally {
    await withinTimeout(context.close(), CLOSE_TIMEOUT_MS, 'Closing the page').catch((err: unknown) => console.error('[guideline-tracking] Could not close a browser context:', err))
  }
}

export function createWebReader(options: WebReaderOptions): WebReader {
  const maxBytes = options.maxBytes ?? MAX_DOCUMENT_BYTES
  const timeoutMs = options.timeoutMs ?? PAGE_TIMEOUT_MS

  async function openOnce(startUrl: string): Promise<OpenedUrl> {
    const guard = options.guard()
    const { url, type, body } = await download(startUrl, guard, maxBytes, timeoutMs)
    if (looksLikePdf(body)) return { kind: 'pdf', url: unwrapArchived(url), bytes: body }
    // Some sites answer an automated visit with an empty page instead of a refusal.
    if (body.length === 0) throw new WebsiteError(`The website refused the automated visit with an empty answer. ${UPLOAD_HINT}`, 'refused')
    if (!/html/i.test(type)) throw new WebsiteError('This address is neither a web page nor a PDF.')
    return withPage({ url, guard, timeoutMs, html: body }, async (_page, finalUrl, facts) => ({
      kind: 'page' as const,
      url: unwrapArchived(finalUrl),
      title: facts.title,
      documents: findDocuments(facts.links.map((link) => ({ ...link, url: unwrapArchived(link.url) })), unwrapArchived(finalUrl)),
      links: facts.links.map((link) => ({ ...link, url: unwrapArchived(link.url) })),
    }))
  }

  const printOnce = (url: string): Promise<PrintedPage> =>
    withPage({ url, guard: options.guard(), timeoutMs }, async (page, finalUrl, facts) => {
      await page.emulateMedia({ media: 'screen' })
      await page.evaluate(KEEP_MAIN_TEXT)
      // The margins keep the text clear of the strip where readPdf looks for running headers.
      const bytes = await page.pdf({ format: 'A4', printBackground: false, margin: { top: PDF_MARGIN, bottom: PDF_MARGIN, left: '18mm', right: '18mm' } })
      return { url: unwrapArchived(finalUrl), title: facts.title, bytes }
    })

  return {
    open: (url) => visitTwice(() => openOnce(url)).catch((err: unknown) => { throw asWebsiteError(err) }),
    printPage: (url) => visitTwice(() => printOnce(url)).catch((err: unknown) => { throw asWebsiteError(err) }),
    async isPdfLink(url) {
      try {
        return looksLikePdf((await downloadStart(url, options.guard(), PDF_CHECK_BYTES, timeoutMs)).body)
      } catch {
        return false
      }
    },
  }
}
