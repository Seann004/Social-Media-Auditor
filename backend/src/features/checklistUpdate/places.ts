import type { VersionItem } from '../guidelineTracking/checklistVersionRepository.js'
import { clauseBody } from '../guidelineTracking/itemMatch.js'
import { wordKey } from '../guidelineTracking/pdfText.js'
import { joinText, sentencesOf, type Sentence } from '../guidelineTracking/sentences.js'
import type { PdfText } from '../guidelineTracking/types.js'

/** Finds the clause a checklist question was written from: by its quote, or by the number printed in the document. */

/** A run of sentences: its first and last one. */
export interface Stretch { from: number; to: number }

/** quote: word for word. alike: in nearly the same words. number: only its printed number fits. */
export interface Place {
  page: number
  text: string
  clause: string | null
  how: 'quote' | 'alike' | 'number'
  /** The first and last sentence. */
  from: number
  to: number
}

export interface TextIndex {
  sentences: readonly Sentence[]
  /** The words of each sentence without its printed number. */
  words: readonly (readonly string[])[]
  /** All of them in a row, each between spaces. */
  stream: string
  /** Where each sentence starts in the stream. */
  starts: readonly number[]
  /** The sentences that hold three words in a row. */
  holders: ReadonlyMap<string, readonly number[]>
}

const PHRASE_WORDS = 3
/** Shorter quotes turn up anywhere. */
const MIN_QUOTE_WORDS = 4
const MIN_ALIKE = 0.5
/** A passage found by its number, at most this many sentences. */
const MAX_NUMBERED_SENTENCES = 12
/** Words that a question and a numbered passage must have in common: a checklist can have numbers of its own. */
const MIN_COMMON_WORDS = 2
const NO_QUOTE = /^(?:n\/?a\b[\s.]*)+$/i

/** A word as it is compared: case and punctuation do not count, amounts do. */
const plainKey = (key: string): string => key.toLowerCase().replace(/[^\p{L}\p{N}$€£%<>≤≥=.]+/gu, '').replace(/^\.+|\.+$|(?<!\d)\.|\.(?!\d)/g, '')

export const plainWords = (text: string): string[] => text.split(/\s+/).map((word) => plainKey(wordKey(word))).filter(Boolean)

const bare = (text: string): string => text.replace(/^[\s(]+|[\s).:]+$/g, '').toLowerCase()

/** The words of a sentence without the number it is listed under: "4.2 Services must" and "4.3 Services must" say the same. */
function bodyOf({ words, clause, isFirst }: Sentence): string[] {
  const label = clause?.split(' ') ?? []
  const own = bare(label.at(-1) ?? '')
  const isNamed = isFirst && words.length > 2 && label.length > 1 && bare(words[0].text) === bare(label[0]) && bare(words[1].text) === bare(label[1])
  const isNumbered = isFirst && words.length > 1 && own !== '' && bare(words[0].text) === own
  return words.slice(isNamed ? 2 : isNumbered ? 1 : 0).map((w) => plainKey(w.key)).filter(Boolean)
}

const phrasesOf = (words: readonly string[]): string[] =>
  Array.from({ length: Math.max(0, words.length - PHRASE_WORDS + 1) }, (_, i) => words.slice(i, i + PHRASE_WORDS).join(' '))

export function createTextIndex(text: PdfText): TextIndex {
  const sentences = sentencesOf(text)
  const words = sentences.map(bodyOf)
  const starts: number[] = []
  const holders = new Map<string, number[]>()
  let length = 1
  words.forEach((own, at) => {
    starts.push(length)
    length += own.reduce((sum, word) => sum + word.length + 1, 0)
    for (const phrase of new Set(phrasesOf(own))) {
      const known = holders.get(phrase)
      if (known) known.push(at)
      else holders.set(phrase, [at])
    }
  })
  return { sentences, words, stream: ` ${words.flat().join(' ')} `, starts, holders }
}

/** The last sentence that starts at or before this point of the stream. */
function sentenceAt(starts: readonly number[], point: number): number {
  let [low, high] = [0, starts.length - 1]
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (starts[middle] <= point) low = middle
    else high = middle - 1
  }
  return low
}

function placeOf(index: TextIndex, how: Place['how'], from: number, to: number): Place {
  const own = index.sentences.slice(from, to + 1)
  return { page: own[0].words[0].rects[0].page, text: own.map((s) => joinText(s.words)).join(' '), clause: own[0].clause, how, from, to }
}

/** Every place where these words stand in a row. */
export function placesOfWords(index: TextIndex, words: readonly string[]): Place[] {
  if (words.length === 0) return []
  const wanted = ` ${words.join(' ')} `
  const places: Place[] = []
  for (let at = index.stream.indexOf(wanted); at !== -1; at = index.stream.indexOf(wanted, at + 1)) {
    places.push(placeOf(index, 'quote', sentenceAt(index.starts, at + 1), sentenceAt(index.starts, at + wanted.length - 2)))
  }
  return places
}

/** The stretch of about the quote's length that shares the most with it. With `through`: only one that touches one of these. */
export function mostAlike(index: TextIndex, words: readonly string[], through?: readonly Stretch[]): Place | null {
  const wanted = new Set(phrasesOf(words))
  if (wanted.size === 0) return null
  const starts = new Set([...wanted].flatMap((phrase) => index.holders.get(phrase) ?? []))
  let best = { share: 0, size: Infinity, from: 0, to: 0 }
  for (const from of starts) {
    const seen = new Set<string>()
    let size = 0
    for (let to = from; to < index.words.length && size < words.length * 1.5; to += 1) {
      size += index.words[to].length
      for (const phrase of phrasesOf(index.words[to])) if (wanted.has(phrase)) seen.add(phrase)
      if (through && !through.some((t) => t.from <= to && from <= t.to)) continue
      const share = seen.size / wanted.size
      if (share > best.share || (share === best.share && size < best.size)) best = { share, size, from, to }
    }
  }
  return best.share >= MIN_ALIKE ? placeOf(index, 'alike', best.from, best.to) : null
}

const LABEL = /\b(?:(standard|section|article|clause|part|chapter|annex|appendix|principle|rule|regulation|example)s?\s+)?(\d{1,3}(?:\.\d{1,3})*)((?:\s*\([a-z]{1,3}\))*)/i
const stem = (word: string): string => word.slice(0, 5)
const longWords = (words: readonly string[]): Set<string> => new Set(words.filter((w) => w.length >= 5).map(stem))
const tight = (text: string): string => text.toLowerCase().replace(/[\s()]+/g, '')

function numberedPlace(index: TextIndex, label: RegExpExecArray, about: ReadonlySet<string>): Place | null {
  const [, name = '', number, letters] = label
  const isExample = /^example$/i.test(name)
  const wanted = [tight(`${name}${number}${letters}`), tight(`${number}${letters}`)]
  const opensExample = ({ words }: Sentence, any = false) => bare(words[0].text) === 'example' && words.length > 1 && (any || bare(words[1].text) === number)
  const belongs = (s: Sentence) => (isExample ? opensExample(s) : s.clause !== null && wanted.includes(tight(s.clause)))
  let best: { place: Place; common: number } | null = null
  for (let from = 0; from < index.sentences.length; from += 1) {
    if (!belongs(index.sentences[from]) || (!isExample && from > 0 && belongs(index.sentences[from - 1]))) continue
    let to = from
    while (to + 1 < index.sentences.length && to - from + 1 < MAX_NUMBERED_SENTENCES) {
      const next = index.sentences[to + 1]
      if (isExample ? opensExample(next, true) || next.clause !== index.sentences[from].clause : !belongs(next)) break
      to += 1
    }
    const common = [...longWords(index.words.slice(from, to + 1).flat())].filter((w) => about.has(w)).length
    if (common >= MIN_COMMON_WORDS && common > (best?.common ?? 0)) best = { place: placeOf(index, 'number', from, to), common }
  }
  return best?.place ?? null
}

/** The clause text of a question, without the "N/A" that some checklists put there. */
export const quoteOf = ({ verbatimClauseText }: Pick<VersionItem, 'verbatimClauseText'>): string => {
  const body = clauseBody(verbatimClauseText)
  return NO_QUOTE.test(body) ? '' : body
}

function locate(item: VersionItem, index: TextIndex): Place | null {
  const quote = quoteOf(item)
  const words = plainWords(quote)
  const label = LABEL.exec(item.reference ?? '')
  if (words.length >= MIN_QUOTE_WORDS) {
    const exact = placesOfWords(index, words)
    // A quote can start with the number that is printed before it.
    const places = exact.length > 0 ? exact : placesOfWords(index, words.slice(1))
    const own = label ? tight(`${label[2]}${label[3]}`) : null
    const found = places.find((p) => p.clause !== null && own !== null && tight(p.clause).endsWith(own)) ?? places[0] ?? mostAlike(index, words)
    if (found) return found
  }
  const about = longWords(plainWords(`${item.itemDescription} ${item.itemName ?? ''} ${quote}`))
  for (const from of [LABEL.exec(quote.slice(0, 80)), label]) {
    const place = from && numberedPlace(index, from, about)
    if (place) return place
  }
  return null
}

/** Where each question's clause stands. A question that fits nowhere is left out. */
export function locateQuestions(items: readonly VersionItem[], index: TextIndex): Map<string, Place> {
  return new Map(items.flatMap((item) => {
    const place = locate(item, index)
    return place ? [[item.itemId, place] as const] : []
  }))
}
