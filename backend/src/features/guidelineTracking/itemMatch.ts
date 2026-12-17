import type { JudgedChange } from './suggest.js'

/** A checklist item of the library, as far as a changed guideline can affect it. */
export interface LibraryItem {
  itemId: string
  itemDescription: string
  category: string
  severity: string
  reference: string | null
  itemName: string | null
  helpText: string | null
  answerOptions: string | null
  verbatimClauseText: string | null
}

export interface AffectedItem {
  item: LibraryItem
  changes: JudgedChange[]
}

/** Words in a row that count as one match. Single words are shared by every rule of a guideline. */
const ROW = 3
const MIN_WORDS = 5
/** Share of the shorter text that must be found in the longer one. */
const SAME_TEXT = 0.6
const SAME_SUBJECT = 0.3
const COMMON = new Set('a an and any are as at be by can do does for from has have if in is it its may must of on or shall should such that the their this to under was were which who will with your you not no all other service services'.split(' '))

export const wordsOf = (text: string): string[] => text.toLowerCase().replace(/[‘’']/g, '').match(/[\p{L}\p{N}]+/gu) ?? []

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

/** How alike two whole sentences are, from 0 to 1: twice the shared words over all words. */
export function likeness(a: string, b: string): number {
  const [own, other] = [wordsOf(a), wordsOf(b)]
  const left = new Map<string, number>()
  for (const word of own) left.set(word, (left.get(word) ?? 0) + 1)
  const common = other.filter((word) => {
    const n = left.get(word) ?? 0
    left.set(word, n - 1)
    return n > 0
  }).length
  return own.length + other.length === 0 ? 0 : (2 * common) / (own.length + other.length)
}

/** The lines of an item's clause: its headings, and the text itself. Wrapped text counts as one. */
export const clauseLines = (text: string): string[] => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
export const isHeading = (line: string): boolean => line.includes('->')

/** The clause without the headings that the checklists put above it. */
export const clauseBody = (text: string | null): string => clauseLines(text ?? '').filter((line) => !isHeading(line)).join(' ')

const clauseNumber = (clause: string | null): string => (clause ?? '').toLowerCase().replace(/\s+/g, '')

function sameSubject(text: string, item: LibraryItem): boolean {
  const subject = new Set(wordsOf(text).filter((w) => !COMMON.has(w)))
  const about = new Set(wordsOf(`${item.itemName ?? ''} ${item.itemDescription} ${clauseBody(item.verbatimClauseText)}`))
  return subject.size > 0 && [...subject].filter((w) => about.has(w)).length / subject.size >= SAME_SUBJECT
}

function isAffected(change: JudgedChange, item: LibraryItem): boolean {
  if (change.before === null) return false
  const body = clauseBody(item.verbatimClauseText)
  const [withOld, withNew] = [shared(change.before, body), change.after === null ? 0 : shared(change.after, body)]
  // An item that was updated already holds the new text.
  if (withNew > withOld) return false
  if (withOld >= SAME_TEXT) return true
  // Another sentence of the same clause, when the item quotes one that is not this.
  if (body !== '' && withOld < SAME_SUBJECT) return false
  const number = clauseNumber(change.clause)
  return number !== '' && number === clauseNumber(item.reference) && sameSubject(change.before, item)
}

/** "report", "reports" and "reporting" are one subject. */
const STEM_CHARS = 5
const subjectOf = (text: string): Set<string> => new Set(wordsOf(text).filter((w) => !COMMON.has(w)).map((w) => w.slice(0, STEM_CHARS)))

/** The questions of the checklist that share the most words with a text. The closest one comes first. */
export function similarQuestions(text: string, items: readonly LibraryItem[], max: number): string[] {
  const subject = subjectOf(text)
  return items
    .map((item) => {
      const own = [...subjectOf(`${item.itemName ?? ''} ${item.itemDescription}`)]
      const common = own.filter((w) => subject.has(w)).length
      return { question: item.itemDescription, common, share: common / (own.length || 1) }
    })
    .filter(({ common }) => common > 0)
    .sort((a, b) => b.common * b.share - a.common * a.share)
    .slice(0, max)
    .map(({ question }) => question)
}

/** True when the change alters what is asked for. */
export const matters = ({ type, meaning }: JudgedChange): boolean => type !== 'moved' && meaning?.direction !== 'same'

/** The items whose clause was reworded or deleted, each with the changes that touch it. */
export function affectedItems(changes: readonly JudgedChange[], items: readonly LibraryItem[]): AffectedItem[] {
  const relevant = changes.filter(matters)
  return items.flatMap((item) => {
    const own = relevant.filter((change) => isAffected(change, item))
    return own.length === 0 ? [] : [{ item, changes: own }]
  })
}
