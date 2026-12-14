/** A guideline a file could belong to. */
export interface Candidate {
  id: string
  name: string
  itemCount: number
  versionCount: number
  /** Words that the official document's file name is likely to have. */
  words: readonly string[]
}

/** Too common in the names of guidelines to say which one it is. */
const COMMON = new Set(['code', 'codes', 'guideline', 'guidelines', 'the', 'and', 'for', 'of', 'act', 'online', 'version', 'final', 'draft'])
const MIN_SHARED = 0.6

const plain = (text: string): string => text.toLowerCase().replace(/\.pdf$/, '').replace(/[^a-z0-9]+/g, ' ').trim()
const telling = (text: string): string[] => plain(text).split(' ').filter((word) => word.length > 2 && !COMMON.has(word))

/** How surely a file is a guideline's document, from 0. */
function likeness(fileName: string, { name, words }: Candidate): number {
  const file = ` ${plain(fileName)} `
  const known = words.map(plain).filter((phrase) => file.includes(` ${phrase} `))
  if (known.length > 0) return 1 + Math.max(...known.map((phrase) => phrase.length)) / 100
  const own = telling(name)
  const shared = own.filter((word) => file.includes(` ${word} `)).length
  return own.length > 0 && shared / own.length >= MIN_SHARED ? shared / own.length : 0
}

/** The guideline that a PDF most likely belongs to, by its file name. Null when none is likely: the admin chooses. */
export function matchFile(fileName: string, candidates: readonly Candidate[]): string | null {
  const ranked = candidates
    .map((candidate) => ({ candidate, score: likeness(fileName, candidate) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.candidate.versionCount - b.candidate.versionCount || b.candidate.itemCount - a.candidate.itemCount)
  return ranked[0]?.candidate.id ?? null
}
