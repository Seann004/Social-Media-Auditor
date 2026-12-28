/** Words in a row that count as one match. Single words are shared by every rule of a guideline. */
const ROW = 3
const MIN_WORDS = 5
/** A question already covers a passage from this much shared text up. */
const COVERED = 0.8

const wordsOf = (text: string): string[] => text.toLowerCase().replace(/[‘’']/g, '').match(/[\p{L}\p{N}]+/gu) ?? []

function rowsOf(words: readonly string[]): Set<string> {
  const rows = new Set<string>()
  for (let i = 0; i + ROW <= words.length; i += 1) rows.add(words.slice(i, i + ROW).join(' '))
  return rows
}

/** How much of a text is in a quote, from 0 to 1. A quote of only a part of it does not cover the rest. */
function heldIn(text: string, quote: string): number {
  const words = wordsOf(text)
  if (words.length < MIN_WORDS) return 0
  const [own, quoted] = [rowsOf(words), rowsOf(wordsOf(quote))]
  return [...own].filter((row) => quoted.has(row)).length / own.size
}

/** The lines of an item's clause: its headings, and the text itself. Wrapped text counts as one. */
const clauseLines = (text: string): string[] => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
const isHeading = (line: string): boolean => line.includes('->')

/** The clause without the headings that the checklists put above it. */
export const clauseBody = (text: string | null): string => clauseLines(text ?? '').filter((line) => !isHeading(line)).join(' ')

/** The questions whose clause holds this text already. */
export const covering = <T extends { verbatimClauseText: string | null }>(text: string, items: readonly T[]): T[] =>
  items.filter((item) => heldIn(text, clauseBody(item.verbatimClauseText)) >= COVERED)
