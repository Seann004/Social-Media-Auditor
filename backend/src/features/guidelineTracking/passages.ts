import type { Sentence } from './sentences.js'

/** Finds a sentence of one document anywhere in the other: moved, and perhaps reworded on the way. */

const PHRASE_WORDS = 3
/** Shorter text that turns up elsewhere is a coincidence, not a move. */
const MIN_WORDS = 6
/** From this share of common phrases up, two sentences are the same passage. Below it, about half of the finds are wrong. */
export const MIN_FOUND_SHARE = 0.5
/** Finds this close are equally good: the text around them decides. */
const AS_GOOD = 0.05

export interface PassageIndex {
  sentences: readonly Sentence[]
  phrases: readonly ReadonlySet<string>[]
  /** The sentences that hold a phrase, by place. */
  holders: ReadonlyMap<string, readonly number[]>
}

export interface FoundPassage {
  /** The sentence's place in the index. */
  at: number
  /** How much the two have in common, from 0 to 1. */
  share: number
}

function phrasesOf(sentence: Sentence): Set<string> {
  const keys = sentence.words.map((w) => w.key)
  return new Set(Array.from({ length: Math.max(0, keys.length - PHRASE_WORDS + 1) }, (_, i) => keys.slice(i, i + PHRASE_WORDS).join(' ')))
}

export function createPassageIndex(sentences: readonly Sentence[]): PassageIndex {
  const phrases = sentences.map(phrasesOf)
  const holders = new Map<string, number[]>()
  phrases.forEach((own, at) => {
    for (const phrase of own) {
      const known = holders.get(phrase)
      if (known) known.push(at)
      else holders.set(phrase, [at])
    }
  })
  return { sentences, phrases, holders }
}

/** How many of the two neighbours are the same: a repeated sentence is told apart by the text around it. */
function neighboursAlike(from: PassageIndex, a: number, to: PassageIndex, b: number): number {
  const same = (step: -1 | 1) => {
    const [mine, other] = [from.sentences[a + step], to.sentences[b + step]]
    return mine !== undefined && other !== undefined && mine.key === other.key ? 1 : 0
  }
  return same(-1) + same(1)
}

const depth = (index: PassageIndex, at: number): number => at / Math.max(1, index.sentences.length)

/** Where sentence `at` of `from` stands in `to`, among the places that `isFree`. Null when it is nowhere. */
export function findPassage(from: PassageIndex, at: number, to: PassageIndex, isFree: (at: number) => boolean): FoundPassage | null {
  const own = from.phrases[at]
  if (from.sentences[at].words.length < MIN_WORDS) return null
  const common = new Map<number, number>()
  for (const phrase of own) for (const holder of to.holders.get(phrase) ?? []) common.set(holder, (common.get(holder) ?? 0) + 1)
  const found = [...common]
    .filter(([place]) => isFree(place))
    .map(([place, n]) => ({ at: place, share: (2 * n) / (own.size + to.phrases[place].size) }))
    .filter(({ share }) => share >= MIN_FOUND_SHARE)
  const highest = Math.max(...found.map((f) => f.share))
  const far = (place: number) => Math.abs(depth(from, at) - depth(to, place))
  const [best] = found
    .filter(({ share }) => share >= highest - AS_GOOD)
    .map((f) => ({ ...f, near: neighboursAlike(from, at, to, f.at) }))
    .sort((x, y) => y.near - x.near || y.share - x.share || far(x.at) - far(y.at))
  return best ? { at: best.at, share: best.share } : null
}
