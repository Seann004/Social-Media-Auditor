export interface PageLink {
  url: string
  text: string
}

/** A document a page links to. */
export interface DocumentLink {
  url: string
  label: string
}

const MAX_DOCUMENTS = 200
const MAX_LABEL_CHARS = 200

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

/** The document whose link text or file name is most like a guideline's name, or null when none is. */
export function suggestDocument(documents: readonly DocumentLink[], guidelineName: string): DocumentLink | null {
  const name = topicWords(guidelineName)
  const scored = documents.map((doc) => ({ doc, score: Math.max(overlap(name, topicWords(doc.label)), overlap(name, topicWords(fileNameOf(doc.url)))) }))
  const best = scored.reduce<(typeof scored)[number] | null>((top, s) => (s.score > (top?.score ?? 0) ? s : top), null)
  return best?.doc ?? null
}

/**
 * Which of a page's documents is the tracked one now. A link that was never there before and is named like the
 * tracked document is its new edition, even while the old one is still listed. Null when nothing is like it.
 */
export function pickDocument(documents: readonly DocumentLink[], tracked: DocumentLink, knownUrls: readonly string[]): DocumentLink | null {
  const fresh = mostAlike(documents.filter((d) => !knownUrls.includes(d.url)), tracked)
  return fresh ?? documents.find((d) => d.url === tracked.url) ?? mostAlike(documents, tracked)
}
