import type { Line, PdfText, Word } from './types.js'

/** A sentence, a heading or a list entry: what one version is compared with the other by. */
export interface Sentence {
  words: readonly Word[]
  key: string
  /** The clause or heading it stands under, such as "4.2" or "Section 5". */
  clause: string | null
  /** It is the first of a paragraph, a heading or a list entry. */
  isFirst: boolean
}

const NUMBERED = /^\(?(\d{1,3}(?:\.\d{1,3}){1,5}|\d{1,3}(?=[.)]))[.)]?$/
const NAMED = /^(article|section|clause|part|chapter|annex|appendix|schedule|standard|principle|recital|rule|regulation)$/i
const NAMED_NUMBER = /^(\d{1,3}[A-Za-z]?(?:\.\d{1,3})*|[IVXLC]{1,6}|[A-Z])[.:)]?$/
const LETTERED = /^\(([a-z]{1,2}|[ivx]{1,5}|\d{1,2})\)$|^([a-z]|[ivx]{1,5})\)$/
/** Bullets, also the private characters that symbol fonts print them with. */
const BULLET = /^(?:[•▪■●○◦‣∙·➢✓*–—-]|[\ue000-\uf8ff]+)$/

const ABBREVIATIONS = new Set(['e.g.', 'i.e.', 'etc.', 'no.', 'nos.', 'art.', 'arts.', 'sec.', 'para.', 'paras.', 'cf.', 'vs.', 'mr.', 'ms.', 'mrs.', 'dr.', 'st.', 'p.', 'pp.', 'v.'])

const MAX_HEADING_WORDS = 16
const HEADING_SIZE = 1.12
const MAX_CLAUSE_CHARS = 80

type Marker = { kind: 'number' | 'letter'; label: string } | { kind: 'bullet' } | null

/** "Article 34 GDPR", "Article 26 of" or "Article 33 (3)": a law that is mentioned, where "Article 5 Principles" is a heading. */
function isMention([first, number, next]: readonly Word[]): boolean {
  if (!next || /[.:)]$/.test(number.text)) return false
  const isAcronym = /^\p{Lu}{2,6}[.,;]?$/u.test(next.text) && first.text !== first.text.toUpperCase()
  return isAcronym || /^[\p{Ll}(]/u.test(next.text)
}

function markerOf(words: readonly Word[]): Marker {
  const [first, second] = words
  const numbered = NUMBERED.exec(first.text)
  if (numbered) return { kind: 'number', label: numbered[1] }
  if (second && NAMED.test(first.text) && /^[A-Z]/.test(first.text) && !isMention(words)) {
    const number = NAMED_NUMBER.exec(second.text)
    if (number) return { kind: 'number', label: `${first.text} ${number[1]}` }
  }
  const lettered = LETTERED.exec(first.text)
  if (lettered) return { kind: 'letter', label: `(${lettered[1] ?? lettered[2]})` }
  return BULLET.test(first.text) ? { kind: 'bullet' } : null
}

/** The letter height most of the text is set in. */
function bodySize(lines: readonly Line[]): number {
  const wordsBySize = new Map<number, number>()
  for (const line of lines) {
    const size = Math.round(line.size * 2000) / 2000
    wordsBySize.set(size, (wordsBySize.get(size) ?? 0) + line.words.length)
  }
  return [...wordsBySize].reduce((best, entry) => (entry[1] > best[1] ? entry : best), [0, 0])[0]
}

const ENDS_SENTENCE = /[.!?]["'”’)\]]*$/

const indentChanged = (prev: Line, line: Line): boolean => Math.abs(prev.words[0].rects[0].x - line.words[0].rects[0].x) > 0.02

/** "(c)" at the start of a line opens a list entry, unless it only wrapped there, as in "Article 5 (a),\n(c) and (d)". */
function opensEntry(prev: Line, line: Line): boolean {
  const marker = markerOf(line.words)
  if (marker?.kind !== 'letter') return marker !== null
  const end = prev.words.at(-1)!.text
  return /[.:;]$/.test(end) || /^(and|or)$/i.test(end) || indentChanged(prev, line)
}

function startsParagraph(prev: Line, line: Line): boolean {
  if (opensEntry(prev, line)) return true
  if (Math.abs(line.size - prev.size) > 0.08 * prev.size) return true
  const nextPageOrColumn = line.page !== prev.page || line.top < prev.top - prev.size
  if (nextPageOrColumn) return ENDS_SENTENCE.test(prev.words.at(-1)!.text) || !/^[\p{Ll}\d("“]/u.test(line.words[0].text)
  return line.top - prev.bottom > 0.75 * line.size
}

function paragraphsOf(lines: readonly Line[]): Line[][] {
  const paragraphs: Line[][] = []
  for (const line of lines) {
    const open = paragraphs.at(-1)
    if (open && !startsParagraph(open.at(-1)!, line)) open.push(line)
    else paragraphs.push([line])
  }
  return paragraphs
}

function endsSentence(words: readonly Word[], i: number): boolean {
  const word = words[i].text
  const next = words[i + 1]
  if (!next || !/[.!?]["'”’)\]]*$/.test(word)) return false
  // "4." or "(a)." opens an entry, and "e.g." is in the middle of one.
  if (i === 0 || ABBREVIATIONS.has(word.toLowerCase().replace(/^\(/, '')) || /^[A-Z]\.$/.test(word)) return false
  return /^["'“‘(\[]*[\p{Lu}\d]/u.test(next.text)
}

function splitSentences(words: readonly Word[]): Word[][] {
  const sentences: Word[][] = []
  let from = 0
  for (let i = 0; i < words.length; i += 1) {
    if (!endsSentence(words, i)) continue
    sentences.push(words.slice(from, i + 1))
    from = i + 1
  }
  return [...sentences, words.slice(from)].filter((s) => s.length > 0)
}

export const joinKeys = (words: readonly Word[]): string => words.map((w) => w.key).join(' ')
export const joinText = (words: readonly Word[]): string => words.map((w) => w.text).join(' ')

const isHeading = (lines: readonly Line[], words: readonly Word[], body: number): boolean =>
  lines[0].size > HEADING_SIZE * body && words.length <= MAX_HEADING_WORDS

/** "4 Advertising" on a line of its own: a heading only when 4 comes next, so that "30 June 2025" or "12 Children" is not one. */
function countedHeading(words: readonly Word[], lastNumber: number): string | null {
  const [first, second] = words
  if (!second || words.length > MAX_HEADING_WORDS || !/^\d{1,2}$/.test(first.text) || !/^\p{Lu}/u.test(second.text)) return null
  if (ENDS_SENTENCE.test(words.at(-1)!.text)) return null
  const number = Number(first.text)
  // Back to 1: the table of contents is over and the text begins.
  return number === lastNumber + 1 || number === 1 ? first.text : null
}

const FOOTNOTE_SIZE = 0.93
export const FOOTNOTE_CLAUSE = 'Footnote'

/** Small print at the foot of a page, set apart so that a sentence of the text above can run on to the next page. */
function splitFootnotes(lines: readonly Line[], body: number): { text: Line[]; notes: Line[] } {
  const lastBodyLine = new Map<number, number>()
  lines.forEach((l, i) => {
    if (l.size >= FOOTNOTE_SIZE * body) lastBodyLine.set(l.page, i)
  })
  const isNote = (l: Line, i: number) => l.size < FOOTNOTE_SIZE * body && lastBodyLine.has(l.page) && i > lastBodyLine.get(l.page)!
  return { text: lines.filter((l, i) => !isNote(l, i)), notes: lines.filter(isNote) }
}

/** Cuts a document into sentences, each knowing the clause it belongs to. Footnotes come after the text. */
export function sentencesOf(doc: PdfText): Sentence[] {
  const body = bodySize(doc.lines)
  const { text, notes } = splitFootnotes(doc.lines, body)
  let clause: string | null = null
  let lastNumber = 0
  const ofText = paragraphsOf(text).flatMap((lines) => {
    const words = lines.flatMap((l) => l.words)
    const marker = markerOf(words)
    const number = marker?.kind === 'number' ? marker.label : marker === null ? countedHeading(words, lastNumber) : null
    if (number !== null) {
      clause = number
      lastNumber = Number(/^\d+/.exec(number)?.[0] ?? lastNumber)
    } else if (marker === null && isHeading(lines, words, body)) {
      clause = joinText(words).slice(0, MAX_CLAUSE_CHARS)
    }
    const label = marker?.kind === 'letter' && clause !== null ? `${clause} ${marker.label}` : clause
    const read = marker?.kind === 'bullet' ? words.slice(1) : words
    return splitSentences(read).map((s, i) => ({ words: s, key: joinKeys(s), clause: label, isFirst: i === 0 }))
  })
  const ofNotes = paragraphsOf(notes).flatMap((lines) =>
    splitSentences(lines.flatMap((l) => l.words)).map((s, i) => ({ words: s, key: joinKeys(s), clause: FOOTNOTE_CLAUSE, isFirst: i === 0 })),
  )
  return [...ofText, ...ofNotes]
}
