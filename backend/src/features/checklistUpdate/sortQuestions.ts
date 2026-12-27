import type { VersionItem } from '../guidelineTracking/checklistVersionRepository.js'
import type { Change } from '../guidelineTracking/types.js'
import type { Follower } from './follow.js'
import type { Place } from './places.js'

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
  changes: readonly Change[]
  follower: Follower
}

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The reference with the new printed number, when it named the old one. */
export function movedReference(reference: string | null, before: string | null, after: string | null): string | null {
  if (!reference || !before || !after || before === after) return reference
  const printed = new RegExp(`(?<![\\p{L}\\p{N}.])${escaped(before).replace(/ /g, '\\s*')}(?![\\p{L}\\p{N}]|\\.\\d)`, 'u')
  return reference.replace(printed, () => after)
}

/** The changes to a passage: those of its own words, or else those under the same number on the same pages. */
function changesTo(place: Place, after: Place | null, { changes, follower }: SortInput): number[] {
  const own = follower.changesOver(place)
  const near = ({ before, after: now }: Change) =>
    (before !== null && Math.abs(before.page - place.page) <= 1) || (now !== null && after !== null && Math.abs(now.page - after.page) <= 1)
  const found = own.length > 0 ? own : changes.filter((c) => c.clause !== null && [place.clause, after?.clause].includes(c.clause) && near(c))
  return (found.length > 0 ? found : changes.filter((c) => c.before?.page === place.page)).map((c) => c.id)
}

export function sortQuestions(input: SortInput): SortedQuestions {
  const { items, before, changes, follower } = input
  const settled: SettledQuestion[] = []
  const toJudge: QuestionToJudge[] = []
  const notFound: string[] = []
  for (const item of items) {
    const place = before.get(item.itemId)
    const same = place && follower.sameWords(place)
    if (place && !same && changes.length > 0) {
      const after = follower.follow(place)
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
