import type { VersionItem } from '../guidelineTracking/checklistVersionRepository.js'
import type { Change } from '../guidelineTracking/types.js'
import { mostAlike, placesOfWords, plainWords, type Place, type TextIndex } from './places.js'

/** Splits a checklist into the questions whose clause did not change, and those that take reading. Code only, no AI. */

export interface SettledQuestion {
  item: VersionItem
  reference: string | null
  page: number | null
  status: 'same' | 'clause_updated'
}

export interface QuestionToJudge {
  item: VersionItem
  before: Place
  /** The passage most like it in the new edition. Null when there is none. */
  after: Place | null
  changeIds: readonly number[]
}

export interface SortedQuestions {
  settled: SettledQuestion[]
  toJudge: QuestionToJudge[]
  /** The ids of settled questions whose clause was not found: only a look at all changes can tell. */
  notFound: string[]
}

export interface SortInput {
  items: readonly VersionItem[]
  before: ReadonlyMap<string, Place>
  beforeText: TextIndex
  afterText: TextIndex
  changes: readonly Change[]
}

/** Fewer words in common are no sign that a change is about a passage. */
const MIN_WORDS = 3

const wordsOf = (index: TextIndex, { from, to }: Place): string[] => index.words.slice(from, to + 1).flat()

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The reference with the new printed number, when it named the old one. */
export function movedReference(reference: string | null, before: string | null, after: string | null): string | null {
  if (!reference || !before || !after || before === after) return reference
  const printed = new RegExp(`(?<![\\p{L}\\p{N}.])${escaped(before).replace(/ /g, '\\s*')}(?![\\p{L}\\p{N}]|\\.\\d)`, 'u')
  return reference.replace(printed, () => after)
}

/** The same words in the new edition: under the same number if they stand there more than once, else about as far down. */
function sameWords(place: Place, { beforeText, afterText }: SortInput): Place | null {
  const depth = (index: TextIndex, at: number) => at / Math.max(1, index.sentences.length)
  const far = (p: Place) => Math.abs(depth(beforeText, place.from) - depth(afterText, p.from))
  const [best] = placesOfWords(afterText, wordsOf(beforeText, place))
    .sort((a, b) => Number(b.clause === place.clause) - Number(a.clause === place.clause) || far(a) - far(b))
  return best ?? null
}

/** The changes to a passage: those of its own words, or else those under the same number on the same pages. */
function changesTo(place: Place, after: Place | null, { beforeText, changes }: SortInput): number[] {
  const own = ` ${wordsOf(beforeText, place).join(' ')} `
  const isIn = (text: string | undefined) => {
    const words = plainWords(text ?? '')
    if (words.length < MIN_WORDS) return false
    const other = ` ${words.join(' ')} `
    // The text of a change still has its printed number.
    return own.includes(other) || other.includes(own) || own.includes(` ${words.slice(1).join(' ')} `)
  }
  const direct = changes.filter((c) => isIn(c.before?.text))
  const near = ({ before, after: now }: Change) =>
    (before !== null && Math.abs(before.page - place.page) <= 1) || (now !== null && after !== null && Math.abs(now.page - after.page) <= 1)
  const found = direct.length > 0 ? direct : changes.filter((c) => c.clause !== null && [place.clause, after?.clause].includes(c.clause) && near(c))
  return (found.length > 0 ? found : changes.filter((c) => c.before?.page === place.page)).map((c) => c.id)
}

export function sortQuestions(input: SortInput): SortedQuestions {
  const { items, before, beforeText, afterText, changes } = input
  const settled: SettledQuestion[] = []
  const toJudge: QuestionToJudge[] = []
  const notFound: string[] = []
  for (const item of items) {
    const place = before.get(item.itemId)
    const same = place && sameWords(place, input)
    if (place && !same && changes.length > 0) {
      const after = mostAlike(afterText, wordsOf(beforeText, place))
      const changeIds = changesTo(place, after, input)
      if (changeIds.length > 0) {
        toJudge.push({ item, before: place, after, changeIds })
        continue
      }
    }
    if (!same) notFound.push(item.itemId)
    const reference = place && same ? movedReference(item.reference, place.clause, same.clause) : item.reference
    const hasMoved = Boolean(place && same) && (reference !== item.reference || same!.page !== place!.page)
    settled.push({ item, reference, page: same?.page ?? null, status: hasMoved ? 'clause_updated' : 'same' })
  }
  return { settled, toJudge, notFound }
}
