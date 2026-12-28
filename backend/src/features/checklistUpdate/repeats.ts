import { meaningByRules } from '../guidelineTracking/meaning.js'
import type { Change } from '../guidelineTracking/types.js'
import type { ChangeJudgement } from './judgeChanges.js'
import { plainWords } from './places.js'

/** A guideline can print the same new text twice, for example in a chapter and in an annex. It is judged once. */

/** A shorter sentence can mean another duty in another place: "Services must do this every year." */
const MIN_WORDS = 15

const saysTheSame = (one: Change, other: Change): boolean =>
  meaningByRules({ type: 'moved', before: one.after, after: other.after })?.direction === 'same'

/** Each later copy of an added text, with the id of the first one. */
export function findRepeats(changes: readonly Change[]): Map<number, number> {
  const firsts: Change[] = []
  const repeats = new Map<number, number>()
  for (const change of changes) {
    if (change.before !== null || change.after === null || plainWords(change.after.text).length < MIN_WORDS) continue
    const first = firsts.find((f) => saysTheSame(f, change))
    if (first) repeats.set(change.id, first.id)
    else firsts.push(change)
  }
  return repeats
}

/** What a copy means, once the first one is judged. */
export function judgementOfRepeat(first: Change, judged: ChangeJudgement): ChangeJudgement {
  if (judged.outcome === 'wording' || judged.outcome === 'not_a_rule') return judged
  return { outcome: 'covered', reason: `The same text is also on page ${first.after?.page} and was judged there.`, itemIds: judged.itemIds, requirements: [] }
}
