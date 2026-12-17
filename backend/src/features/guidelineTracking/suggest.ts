import { affectedItems, clauseBody, isHeading, likeness, shared, wordsOf, type AffectedItem, type LibraryItem } from './itemMatch.js'
import type { Direction, Meaning } from './meaning.js'
import { readRule } from './ruleWords.js'
import type { ChangePart, ChangeType } from './types.js'

/** A change of the document together with what it means. */
export interface JudgedChange {
  id: number
  type: ChangeType
  clause: string | null
  before: string | null
  after: string | null
  parts: readonly ChangePart[]
  meaning: Meaning | null
}

export interface SuggestionChange {
  clause: string | null
  before: string | null
  after: string | null
  parts: readonly ChangePart[]
  direction: Direction | null
  reason: string | null
}

export interface SuggestionDraft {
  kind: 'edit' | 'remove' | 'add'
  /** Null for a new item. */
  itemId: string | null
  reference: string | null
  category: string
  severity: string
  changes: readonly SuggestionChange[]
  oldQuestion: string | null
  question: string | null
  oldClauseText: string | null
  clauseText: string | null
  writtenBy: 'rules' | 'ai'
}

const DEFAULT_SEVERITY = 'major'
const DEFAULT_CATEGORY = 'New requirements'
/** An item already covers a new passage from this much shared text up. */
const COVERED = 0.8
/** "Shortcuts: Links to …" */
const PRACTICE_NAME = /^([^:.;]{3,60}):\s/
const MIN_SWAPPED_LETTERS = 5
/** A sentence of an item that quotes the document loosely is the one that changed from this likeness up. */
const SAME_SENTENCE = 0.7

const escaped = (word: string): string => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Finds a text wherever its lines were broken, and whichever quote marks it has. */
function findText(text: string): RegExp {
  return new RegExp(text.trim().split(/\s+/).map((w) => escaped(w).replace(/[‘’']/g, "[‘’']").replace(/[“”"]/g, '[“”"]')).join('\\s+'), 'i')
}

const tidy = (text: string): string => text.split('\n').map((line) => line.replace(/ {2,}/g, ' ').trim()).filter(Boolean).join('\n')

/** The clause number that a sentence of the document can start with. The checklists keep it in a field of its own. */
const NUMBERED = /^(?:\d+(?:\.\d+)+[.)]?|\d+[.)]|\((?:[a-z]|[ivx]+|\d+)\)|\d+(?=\s+\p{Lu}))\s+/u
const unnumbered = (text: string): string => text.replace(NUMBERED, '')

/** For an item that quotes the old text loosely: its most alike sentence gives way to the new one. The rest stays, and so does all of it when none is alike. */
function replaceAlike(clause: string, before: string, after: string): string {
  const pieces = clause.split(/(\r?\n)/).flatMap((line) => (isHeading(line) ? [line] : line.split(/((?<=[.!?;])\s+)/)))
  const scores = pieces.map((piece) => (isHeading(piece) ? 0 : likeness(piece, before)))
  const highest = Math.max(...scores)
  if (highest < SAME_SENTENCE) return clause
  const best = scores.indexOf(highest)
  return tidy(pieces.map((piece, i) => (i === best ? after : piece)).join(''))
}

function applyToClause(clause: string, change: JudgedChange): string {
  if (change.before === null) return clause
  if (findText(change.before).test(clause)) return tidy(clause.replace(findText(change.before), () => change.after ?? ''))
  const [before, after] = [unnumbered(change.before), unnumbered(change.after ?? '')]
  const found = findText(before)
  if (found.test(clause)) return tidy(clause.replace(found, () => after))
  return replaceAlike(clause, before, after)
}

/** Words worth swapping in a question: a number, or a word with a meaning of its own. Duties are not: a question has none. */
const isTelling = (text: string): boolean =>
  readRule(text).duties.length === 0 && (/\d/.test(text) || wordsOf(text).some((word) => word.length >= MIN_SWAPPED_LETTERS))

function applyToQuestion(question: string, { parts }: JudgedChange): string {
  return parts.reduce((text, part, i) => {
    const next = parts[i + 1]
    if (part.op !== 'removed' || next?.op !== 'added' || !isTelling(part.text)) return text
    const word = new RegExp(`(?<![\\p{L}\\p{N}])${findText(part.text).source}(?![\\p{L}\\p{N}])`, 'giu')
    return (text.match(word) ?? []).length === 1 ? text.replace(word, () => next.text) : text
  }, question)
}

const shown = ({ clause, before, after, parts, meaning }: JudgedChange): SuggestionChange =>
  ({ clause, before, after, parts, direction: meaning?.direction ?? null, reason: meaning?.reason ?? null })

function draftForItem({ item, changes }: AffectedItem): SuggestionDraft {
  const clauseText = item.verbatimClauseText === null ? null : changes.reduce(applyToClause, item.verbatimClauseText)
  const isGone = clauseBody(item.verbatimClauseText) !== '' && clauseBody(clauseText) === '' && changes.every((c) => c.after === null)
  return {
    kind: isGone ? 'remove' : 'edit',
    itemId: item.itemId,
    reference: item.reference,
    category: item.category,
    severity: item.severity,
    changes: changes.map(shown),
    oldQuestion: item.itemDescription,
    question: isGone ? null : changes.reduce(applyToQuestion, item.itemDescription),
    oldClauseText: item.verbatimClauseText,
    clauseText: isGone ? null : clauseText,
    writtenBy: 'rules',
  }
}

/** The category of the items with the closest clause number. */
function categoryFor(clause: string | null, items: readonly LibraryItem[]): string {
  const path = (text: string | null) => (text ?? '').match(/\d+|[a-z]+/gi) ?? []
  const target = path(clause)
  const depth = (item: LibraryItem) => {
    const own = path(item.reference)
    const differs = target.findIndex((part, i) => part !== own[i])
    return differs === -1 ? target.length : differs
  }
  const best = items.reduce<{ item: LibraryItem; depth: number } | null>((top, item) => (depth(item) > (top?.depth ?? 0) ? { item, depth: depth(item) } : top), null)
  return best?.item.category ?? DEFAULT_CATEGORY
}

/** Whether the checklist has an item about this text already. */
export const isCovered = (text: string, items: readonly LibraryItem[]): boolean => items.some((item) => shared(text, clauseBody(item.verbatimClauseText)) >= COVERED)

const unquoted = (text: string): string => text.toLowerCase().replace(/[‘’“”"]/g, "'").replace(/\s+/g, ' ')

/** Whether the checklist cites this passage by its name only, as "Best Practices: 'Shortcuts'" does for "Shortcuts: Links to …". */
function isNamedIn(text: string, items: readonly LibraryItem[]): boolean {
  const name = PRACTICE_NAME.exec(text)?.[1]
  return name !== undefined && items.some((item) => unquoted(clauseBody(item.verbatimClauseText)).includes(`'${unquoted(name)}'`))
}

const repeats = (text: string, other: string): boolean => unnumbered(text) === unnumbered(other) || shared(text, other) >= COVERED

function draftNewItem(change: JudgedChange, items: readonly LibraryItem[]): SuggestionDraft {
  const text = unnumbered(change.after ?? '')
  return {
    kind: 'add', itemId: null, reference: change.clause, category: categoryFor(change.clause, items), severity: DEFAULT_SEVERITY,
    changes: [shown(change)], oldQuestion: null, question: `Is this requirement met? "${text}"`, oldClauseText: null, clauseText: text, writtenBy: 'rules',
  }
}

/** What an admin could change in the checklist after the document changed. Written by fixed rules; AI may word the questions better. */
export function draftSuggestions(changes: readonly JudgedChange[], items: readonly LibraryItem[]): SuggestionDraft[] {
  const isNew = ({ type, after, meaning }: JudgedChange) =>
    type === 'added' && meaning?.direction === 'stricter' && !isCovered(after ?? '', items) && !isNamedIn(after ?? '', items)
  // A document can state a rule in a chapter and again in an annex.
  const fresh = changes.filter(isNew).reduce<JudgedChange[]>((kept, c) => (kept.some((k) => repeats(k.after ?? '', c.after ?? '')) ? kept : [...kept, c]), [])
  return [...affectedItems(changes, items).map(draftForItem), ...fresh.map((c) => draftNewItem(c, items))]
}
