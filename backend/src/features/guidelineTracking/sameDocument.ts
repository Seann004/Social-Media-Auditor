import { editionParts, type DocumentLink } from './documentLinks.js'
import { plainText } from './pdfText.js'
import type { PdfText } from './types.js'

/**
 * Whether a PDF found on the website is a new edition of the saved version, or another document that only has an alike
 * name (a letter about the guideline, a translation). Measured on the EDPB guideline of December 2026: the 2023 edition
 * keeps 93% of the 2022 draft's three-word phrases, a consultation letter 2%, the Romanian translation 1%.
 */
export const NEW_VERSION_SHARE = 0.5
/**
 * With less of the saved version than this, the found PDF is another document, unless most of it comes from the saved
 * version, as in a short older edition. Letters quote: up to 27% of a real one was the guideline's text (January 2027).
 */
export const DIFFERENT_BELOW = 0.15
/** With the guideline inside, but mostly about other things. */
const PART_BELOW = 0.25
const PHRASE_WORDS = 3
/**
 * Two texts in one language share small words, whatever they say. Measured in January 2027 on the EDPB guideline: other
 * English documents share 22 to 38 of the 50 most used words.
 */
const MOST_USED = 50
const SAME_LANGUAGE_SHARE = 0.3

/** What a found PDF seems to be, next to the saved version most like it. An admin decides. */
export type Likeness = 'likely' | 'older' | 'part' | 'unsure' | 'different'

/** How much of the saved version is in the document, and how much of the document is in the saved version, from 0 to 1. */
export interface Shares {
  share: number
  backShare: number
}

export const wordsOf = (text: PdfText): string[] =>
  plainText(text).toLowerCase().split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean)

function phrasesOf(words: readonly string[], size: number): Set<string> {
  const phrases = new Set<string>()
  for (let i = 0; i + size <= words.length; i++) phrases.add(words.slice(i, i + size).join(' '))
  return phrases
}

function shareOf(before: readonly string[], after: readonly string[]): number {
  const size = Math.min(PHRASE_WORDS, before.length)
  if (size === 0) return 0
  const [kept, seen] = [phrasesOf(before, size), phrasesOf(after, size)]
  let shared = 0
  for (const phrase of kept) if (seen.has(phrase)) shared += 1
  return shared / kept.size
}

/** The share, from 0 to 1, of the saved version's phrases that are also in the found document. */
export const sharedShare = (saved: PdfText, found: PdfText): number => shareOf(wordsOf(saved), wordsOf(found))

export const sharesOf = (saved: readonly string[], found: readonly string[]): Shares => ({ share: shareOf(saved, found), backShare: shareOf(found, saved) })

function mostUsed(words: readonly string[]): Set<string> {
  const counts = new Map<string, number>()
  for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1)
  return new Set([...counts].sort((a, b) => b[1] - a[1]).slice(0, MOST_USED).map(([word]) => word))
}

/** Tells a rewritten text from a translation: neither keeps the phrases. */
export function isSameLanguage(saved: readonly string[], found: readonly string[]): boolean {
  const [ofSaved, ofFound] = [mostUsed(saved), mostUsed(found)]
  const size = Math.min(ofSaved.size, ofFound.size)
  return size > 0 && [...ofSaved].filter((word) => ofFound.has(word)).length / size >= SAME_LANGUAGE_SHARE
}

const keepsLittle = ({ share, backShare }: Shares): boolean => share < DIFFERENT_BELOW && backShare < NEW_VERSION_SHARE

/** An unsure PDF with hardly any of the text: only its name and its language say that it may be a new edition. */
export const isRewritten = ({ flag, share, backShare }: { flag: Likeness | null; share: number | null; backShare?: number | null }): boolean =>
  flag === 'unsure' && keepsLittle({ share: share ?? 0, backShare: backShare ?? 0 })

/** `mayBeRewritten`: its name and its language fit a new edition, so hardly any shared text does not make it another document. */
export function judgeDocument({ share, backShare, isOlder, mayBeRewritten = false }: Shares & { isOlder: boolean; mayBeRewritten?: boolean }): Likeness {
  if (keepsLittle({ share, backShare })) return mayBeRewritten ? 'unsure' : 'different'
  if (share >= NEW_VERSION_SHARE && backShare < PART_BELOW) return 'part'
  if (isOlder && Math.max(share, backShare) >= NEW_VERSION_SHARE) return 'older'
  return share >= NEW_VERSION_SHARE ? 'likely' : 'unsure'
}

const FROM_ALIKE: readonly Likeness[] = ['likely', 'part', 'unsure', 'different']

/** Which of two saved versions a document is more like. What it seems to be counts first: a short text can be in anything. */
export function moreAlike(a: Shares, b: Shares): Shares {
  const rank = (shares: Shares) => FROM_ALIKE.indexOf(judgeDocument({ ...shares, isOlder: false }))
  const both = ({ share, backShare }: Shares) => share + backShare
  return (rank(b) - rank(a) || both(a) - both(b)) < 0 ? b : a
}

/** Whether a link names an earlier edition than the tracked one: by version number, else by year, else by the folder's month. Only what both say counts. */
export function isOlderEdition(link: DocumentLink, tracked: DocumentLink): boolean {
  const [own, other] = [editionParts(link), editionParts(tracked)]
  if (own.version && other.version) return own.version[0] !== other.version[0] ? own.version[0] < other.version[0] : own.version[1] < other.version[1]
  if (own.year && other.year && own.year !== other.year) return own.year < other.year
  return Boolean(own.folder && other.folder && own.folder < other.folder)
}
