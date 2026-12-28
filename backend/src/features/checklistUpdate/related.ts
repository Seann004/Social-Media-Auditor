import { joinText } from '../guidelineTracking/sentences.js'
import { plainWords, type TextIndex } from './places.js'

/** Finds what a document says about a subject, by its words. Without it, "not found nearby" would pass for "not in the guideline". */

const MAX_PASSAGES = 3
/** A best practice often goes on for a sentence or two after the one that names it. */
const SENTENCES = 3
const MAX_CHARS = 500
const MIN_WORD_LETTERS = 4
/** A passage with less than this share of the best one's score is about something else. */
const MIN_SHARE = 0.4

const stemsOf = (words: readonly string[]): Set<string> => new Set(words.filter((w) => w.length >= MIN_WORD_LETTERS).map((w) => w.slice(0, 6)))

/** The passages that share the most, and the rarest, words with `about`. The best comes first. */
export function relatedPassages(index: TextIndex, about: string): string[] {
  const wanted = stemsOf(plainWords(about))
  const stems = index.words.map(stemsOf)
  const count = new Map<string, number>()
  for (const own of stems) for (const stem of own) if (wanted.has(stem)) count.set(stem, (count.get(stem) ?? 0) + 1)
  // A word that stands everywhere says little about where the subject is.
  const weight = (stem: string): number => Math.log(1 + index.sentences.length / (count.get(stem) ?? Infinity))
  const scored = stems
    .map((own, at) => ({ at, score: [...own].reduce((sum, stem) => sum + (count.has(stem) ? weight(stem) : 0), 0) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.at - b.at)
  const taken: { at: number; text: string }[] = []
  for (const { at, score } of scored) {
    if (taken.length === MAX_PASSAGES || score < scored[0].score * MIN_SHARE) break
    if (taken.some((t) => Math.abs(t.at - at) < SENTENCES)) continue
    const text = index.sentences.slice(at, at + SENTENCES).map((s) => joinText(s.words)).join(' ').slice(0, MAX_CHARS)
    const own = index.words[at].join(' ')
    if (taken.some((t) => index.words[t.at].join(' ') === own)) continue
    taken.push({ at, text })
  }
  return taken.map((t) => t.text)
}
