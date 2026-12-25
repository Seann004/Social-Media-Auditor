import { plainText } from './pdfText.js'
import type { PdfText } from './types.js'

/**
 * Whether a PDF found on the website is a new edition of the saved version, or another document that only has an alike
 * name (a letter about the guideline, a translation). Measured on the EDPB guideline of December 2026: the 2023 edition
 * keeps 93% of the 2022 draft's three-word phrases, a consultation letter 2%, the Romanian translation 1%.
 */
export const NEW_VERSION_SHARE = 0.5
/** Under this, the found PDF is another document. Between the two, an admin decides. */
export const DIFFERENT_BELOW = 0.15
const PHRASE_WORDS = 3

export type Likeness = 'new_version' | 'unsure' | 'different'

const wordsOf = (text: PdfText): string[] =>
  plainText(text).toLowerCase().split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean)

function phrasesOf(words: readonly string[], size: number): Set<string> {
  const phrases = new Set<string>()
  for (let i = 0; i + size <= words.length; i++) phrases.add(words.slice(i, i + size).join(' '))
  return phrases
}

/** The share, from 0 to 1, of the saved version's phrases that are also in the found document. */
export function sharedShare(saved: PdfText, found: PdfText): number {
  const [before, after] = [wordsOf(saved), wordsOf(found)]
  const size = Math.min(PHRASE_WORDS, before.length)
  if (size === 0) return 0
  const [kept, seen] = [phrasesOf(before, size), phrasesOf(after, size)]
  let shared = 0
  for (const phrase of kept) if (seen.has(phrase)) shared += 1
  return shared / kept.size
}

export function judgeShare(share: number): Likeness {
  if (share >= NEW_VERSION_SHARE) return 'new_version'
  return share >= DIFFERENT_BELOW ? 'unsure' : 'different'
}
