export interface PageLink {
  url: string
  text: string
  /** Sits in the page's main part, not in a menu, header or footer. Unknown on older readers. */
  inMain?: boolean
}

/** A document a page links to. */
export interface DocumentLink {
  url: string
  label: string
  /** The page one level down where it was found. Absent for the page that was typed in. */
  foundOn?: { url: string; title: string }
}

const MAX_DOCUMENTS = 200
const MAX_LABEL_CHARS = 200
export const MAX_PAGES_TO_VISIT = 10
export const MAX_FILE_LIKE_LINKS = 20

/** Query parts that only change from visit to visit, such as eSafety's ?v=1797802739784. */
const CACHE_BUSTERS = new Set(['v', 't', 'ts', '_', 'cb', 'cachebuster', 'timestamp'])
const LONG_NUMBER = /^\d{8,}$/

/** The address without a #part and without parts that change on every visit, for telling documents apart. */
export function stableAddress(url: string): string {
  if (!URL.canParse(url)) return url
  const parsed = new URL(url)
  parsed.hash = ''
  for (const [name, value] of [...parsed.searchParams]) {
    if (CACHE_BUSTERS.has(name.toLowerCase()) && LONG_NUMBER.test(value)) parsed.searchParams.delete(name)
  }
  return parsed.href
}

function absolute(url: string, pageUrl: string): string | null {
  try {
    const parsed = new URL(url, pageUrl)
    parsed.hash = ''
    return /^https?:$/.test(parsed.protocol) ? parsed.href : null
  } catch {
    return null
  }
}

function fileNameOf(url: string): string {
  const last = new URL(url).pathname.split('/').filter(Boolean).at(-1) ?? ''
  try {
    return decodeURIComponent(last)
  } catch {
    return last
  }
}

const isPdfLink = (url: string, text: string): boolean => /\.pdf(?![a-z0-9])/i.test(url) || /\bpdf\b/i.test(text)

/** The PDFs a page links to, each once, in page order. */
export function findDocuments(links: readonly PageLink[], pageUrl: string): DocumentLink[] {
  const found = new Map<string, DocumentLink>()
  for (const link of links) {
    const url = absolute(link.url, pageUrl)
    if (url === null || found.has(url) || !isPdfLink(url, link.text)) continue
    const text = link.text.replace(/\s+/g, ' ').trim()
    found.set(url, { url, label: (text || fileNameOf(url) || url).slice(0, MAX_LABEL_CHARS) })
  }
  return [...found.values()].slice(0, MAX_DOCUMENTS)
}

/** Words that say which edition or file it is, or say nothing, rather than what the document is about. */
const NOT_TOPIC = new Set(
  'the a an of on in for and to by with how pdf mb kb en eng english version final draft edition revised updated update new latest download read view open file document documents january february march april may june july august september october november december'.split(' '),
)

/** Words that most of a regulator's documents share. */
const KIND_OF_DOCUMENT = new Set('guideline guidelines guidance code codes practice regulation regulations act law standard standards statement opinion recommendation recommendations under'.split(' '))

function topicWords(text: string): Set<string> {
  const words = text.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').split(/[^\p{L}]+/u).filter((w) => w.length > 1 && !NOT_TOPIC.has(w))
  const telling = words.filter((w) => !KIND_OF_DOCUMENT.has(w))
  return new Set(telling.length > 0 ? telling : words)
}

/** Numbers like the 05/2020 of "Guidelines 05/2020", without dates. */
function documentNumbers({ label }: DocumentLink): Set<string> {
  return new Set([...label.matchAll(/(?<![\d/])0*(\d{1,4}\/\d{2,4})(?![\d/])/g)].map((m) => m[1]))
}

/** Each has a number that the other does not: two documents, however alike their names are. */
function areNumberedApart(a: DocumentLink, b: DocumentLink): boolean {
  const [ofA, ofB] = [documentNumbers(a), documentNumbers(b)]
  return [...ofA].some((n) => !ofB.has(n)) && [...ofB].some((n) => !ofA.has(n))
}

function overlap(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0
  return (2 * [...a].filter((w) => b.has(w)).length) / (a.size + b.size)
}

/** How alike two documents' names are, from 0 to 1, by link text or by file name, whichever says more. */
function nameLikeness(a: DocumentLink, b: DocumentLink): number {
  return Math.max(overlap(topicWords(a.label), topicWords(b.label)), overlap(topicWords(fileNameOf(a.url)), topicWords(fileNameOf(b.url))))
}

const SAME_DOCUMENT = 0.5

function mostAlike(documents: readonly DocumentLink[], tracked: DocumentLink): DocumentLink | null {
  const candidates = documents.filter((doc) => !areNumberedApart(doc, tracked))
  const scored = candidates.map((doc) => ({ doc, score: nameLikeness(doc, tracked) })).filter((s) => s.score >= SAME_DOCUMENT)
  return scored.length === 0 ? null : scored.reduce((best, s) => (s.score > best.score ? s : best)).doc
}

/** Which edition a link seems to be, the most telling part first: the final text, its version, its year, and the folder it was put in. */
function editionOf({ url, label }: DocumentLink): readonly number[] {
  const name = `${label} ${fileNameOf(url)}`.toLowerCase()
  const version = /(?<![a-z])(?:v|version|edition)[\s._-]*(\d{1,3})(?:\.(\d{1,3}))?(?!\d)/.exec(name)
  const years = [...name.matchAll(/(?<![\d/])20\d{2}(?!\d)/g)].map((m) => Number(m[0]))
  const folder = /\/(20\d{2})[-/](0[1-9]|1[0-2])\//.exec(new URL(url).pathname)
  return [
    /(?<![a-z])draft(?![a-z])/.test(name) ? 0 : 1,
    Number(version?.[1] ?? 0),
    Number(version?.[2] ?? 0),
    Math.max(0, ...years),
    folder ? Number(folder[1] + folder[2]) : 0,
  ]
}

function isNewer(a: DocumentLink, b: DocumentLink): boolean {
  const [ofA, ofB] = [editionOf(a), editionOf(b)]
  const differs = ofA.findIndex((part, i) => part !== ofB[i])
  return differs !== -1 && ofA[differs] > ofB[differs]
}

/**
 * The document whose link text or file name is most like one of a guideline's names (its own, and the official
 * title when that is known), or null when none is. Of equally alike documents, the newest edition.
 */
export function suggestDocument(documents: readonly DocumentLink[], names: readonly string[]): DocumentLink | null {
  const topics = names.map(topicWords)
  const likeness = (doc: DocumentLink) =>
    Math.max(0, ...topics.flatMap((topic) => [overlap(topic, topicWords(doc.label)), overlap(topic, topicWords(fileNameOf(doc.url)))]))
  const scored = documents.map((doc) => ({ doc, score: likeness(doc) })).filter((s) => s.score > 0)
  if (scored.length === 0) return null
  return scored.reduce((best, s) => (s.score > best.score || (s.score === best.score && isNewer(s.doc, best.doc)) ? s : best)).doc
}

const sameText = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()

/** For names that say nothing, such as "Download PDF" to /a81f.pdf: the only new link, when it reads like the one that is gone. */
function successorOf(fresh: readonly DocumentLink[], tracked: DocumentLink): DocumentLink | null {
  return fresh.length === 1 && tracked.label !== '' && sameText(fresh[0].label, tracked.label) ? fresh[0] : null
}

/** What a check does with a page's documents: the one it follows now, and the new ones that may be its next edition. */
export interface DocumentChoices {
  /** The tracked document, or the one most like it among those seen before. Null when the page lists neither. */
  current: DocumentLink | null
  /** Links never there before, named like the tracked document, the most alike first. Their text decides: see sameDocument.ts. */
  candidates: DocumentLink[]
}

/**
 * Sorts a page's documents, on the typed page and on the pages it links to alike. A name alone does not make a new
 * edition: a letter about a guideline is named like it too, so each candidate is opened and compared before it is followed.
 */
export function rankDocuments(documents: readonly DocumentLink[], tracked: DocumentLink, knownUrls: readonly string[]): DocumentChoices {
  const known = new Set(knownUrls.map(stableAddress))
  const trackedAt = stableAddress(tracked.url)
  const isFresh = (d: DocumentLink) => !known.has(stableAddress(d.url))
  const fresh = documents.filter(isFresh)
  const listed = documents.find((d) => stableAddress(d.url) === trackedAt)
  const current = listed ?? mostAlike(documents.filter((d) => !isFresh(d)), tracked)
  const alike = fresh
    .filter((doc) => !areNumberedApart(doc, tracked))
    .map((doc) => ({ doc, score: nameLikeness(doc, tracked) }))
    .filter((s) => s.score >= SAME_DOCUMENT)
    .sort((a, b) => b.score - a.score)
    .map((s) => s.doc)
  const successor = alike.length === 0 && !current ? successorOf(fresh, tracked) : null
  return { current, candidates: successor ? [successor] : alike }
}

const isWebAddress = (url: string): boolean => /^https?:$/.test(new URL(url).protocol)

/**
 * Pages on the same website, linked from the page's main part, to look for documents one level down: those whose
 * name fits one of the guideline's names first, then in page order. Uses all links when the page has no main part.
 */
export function pickPagesToVisit(links: readonly PageLink[], pageUrl: string, names: readonly string[], max = MAX_PAGES_TO_VISIT): PageLink[] {
  const page = new URL(pageUrl)
  const hasMain = links.some((link) => link.inMain)
  const seen = new Set([stableAddress(page.href)])
  const candidates: PageLink[] = []
  for (const link of links) {
    const url = absolute(link.url, pageUrl)
    if (url === null || (hasMain && !link.inMain) || isPdfLink(url, link.text)) continue
    const key = stableAddress(url)
    if (new URL(url).hostname !== page.hostname || seen.has(key)) continue
    seen.add(key)
    candidates.push({ ...link, url })
  }
  const topics = names.map(topicWords)
  const fit = (link: PageLink) => Math.max(0, ...topics.map((topic) => overlap(topic, topicWords(`${link.text} ${new URL(link.url).pathname}`))))
  return candidates
    .map((link, order) => ({ link, order, score: fit(link) }))
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, max)
    .map(({ link }) => link)
}

const FILE_LIKE_TEXT = /\b(download|file|attachment)s?\b/i
const FILE_LIKE_ADDRESS = /\/(download|attachment|file)s?(\/|$)|[?&](id|file)=/i

/** Links that may lead to a document without saying PDF, such as "Download" to /node/12. Each once, in page order. */
export function findFileLikeLinks(links: readonly PageLink[], pageUrl: string, max = MAX_FILE_LIKE_LINKS): DocumentLink[] {
  const found = new Map<string, DocumentLink>()
  for (const link of links) {
    const url = absolute(link.url, pageUrl)
    if (url === null || isPdfLink(url, link.text) || !isWebAddress(url)) continue
    const key = stableAddress(url)
    if (found.has(key)) continue
    const { pathname, search } = new URL(url)
    if (!FILE_LIKE_TEXT.test(link.text) && !FILE_LIKE_ADDRESS.test(pathname + search)) continue
    const text = link.text.replace(/\s+/g, ' ').trim()
    found.set(key, { url, label: (text || fileNameOf(url) || url).slice(0, MAX_LABEL_CHARS) })
    if (found.size === max) break
  }
  return [...found.values()]
}

/** Each document once, the first time it is listed: the typed page's list comes first, then each page one level down. */
export function mergeDocuments(lists: readonly (readonly DocumentLink[])[]): DocumentLink[] {
  const found = new Map<string, DocumentLink>()
  for (const doc of lists.flat()) {
    const key = stableAddress(doc.url)
    if (!found.has(key)) found.set(key, doc)
  }
  return [...found.values()]
}
