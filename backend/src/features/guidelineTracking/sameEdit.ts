import type { Meaning } from './meaning.js'
import { EXCEPTION, NOBODY } from './meaning.js'
import { readRule } from './ruleWords.js'
import type { Change } from './types.js'

/** Words that can turn a rule around wherever they stand, so that one place says nothing about the next. */
const TURNS_RULE = /\b(?:not|no|only|or|and|if|all|any|every|each|unless|until)\b/i

const plain = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

function canRepeat(text: string): boolean {
  const { duties, quantities } = readRule(text)
  return duties.length + quantities.length === 0 && ![EXCEPTION, NOBODY, TURNS_RULE].some((way) => way.test(text))
}

/**
 * The edit itself, without the sentence around it: a term that was renamed all over a document is the same edit every time.
 * Null when its place decides what it does: a duty, a limit, an exception, or words that only came or went.
 */
export function editKey({ type, parts }: Pick<Change, 'type' | 'parts'>): string | null {
  if (type !== 'modified') return null
  const edits = parts.filter(({ op, text }) => op !== 'same' && plain(text) !== '')
  // A single letter is the mark of a footnote or of a list entry, or an article.
  const words = edits.filter(({ text }) => plain(text).length > 1)
  const isSwap = words.some(({ op }) => op === 'removed') && words.some(({ op }) => op === 'added')
  if (edits.length === 0 || (words.length > 0 && !isSwap) || !edits.every(({ text }) => canRepeat(text))) return null
  return JSON.stringify([...new Set(edits.map(({ op, text }) => `${op} ${plain(text)}`))].sort())
}

const REPEATED = 'The same edit as elsewhere in the document.'

/** Fills in what is known from another place with the same edit, but only that it changes nothing: all else is judged one by one. */
export function withSameEdits<C extends Change & { meaning: Meaning | null }>(changes: readonly C[]): C[] {
  const harmless = new Map<string, string>()
  const mattered = new Set<string>()
  for (const change of changes) {
    const key = editKey(change)
    if (key === null || change.meaning === null) continue
    if (change.meaning.direction !== 'same') mattered.add(key)
    else if (!harmless.has(key)) harmless.set(key, change.meaning.reason)
  }
  return changes.map((change) => {
    const key = change.meaning === null ? editKey(change) : null
    const reason = key === null || mattered.has(key) ? undefined : harmless.get(key)
    return reason === undefined ? change : { ...change, meaning: { direction: 'same', reason: `${REPEATED} ${reason}`, by: 'ai' } }
  })
}

/** What to ask about: one of each repeated edit, and all of them once one was found to matter. */
export function toAskAbout<C extends Change & { meaning: Meaning | null }>(changes: readonly C[]): C[] {
  const known = new Set(changes.flatMap((c) => (c.meaning === null ? [] : (editKey(c) ?? []))))
  const asked = new Set<string>()
  return changes.filter((change) => {
    if (change.meaning !== null) return false
    const key = editKey(change)
    if (key === null || known.has(key)) return true
    if (asked.has(key)) return false
    asked.add(key)
    return true
  })
}
