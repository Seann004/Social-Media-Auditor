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

/** How much of the shorter text is in the longer one, from 0 to 1. */
export function shared(a: string, b: string): number {
  const [short, long] = [wordsOf(a), wordsOf(b)].sort((x, y) => x.length - y.length)
  if (short.length < MIN_WORDS) return 0
  const [inShort, inLong] = [rowsOf(short), rowsOf(long)]
  return [...inShort].filter((row) => inLong.has(row)).length / inShort.size
}

/** The lines of an item's clause: its headings, and the text itself. Wrapped text counts as one. */
const clauseLines = (text: string): string[] => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
const isHeading = (line: string): boolean => line.includes('->')

/** The clause without the headings that the checklists put above it. */
export const clauseBody = (text: string | null): string => clauseLines(text ?? '').filter((line) => !isHeading(line)).join(' ')

/** Whether the checklist has a question about this text already. */
export const isCovered = (text: string, items: readonly { verbatimClauseText: string | null }[]): boolean =>
  items.some((item) => shared(text, clauseBody(item.verbatimClauseText)) >= COVERED)
