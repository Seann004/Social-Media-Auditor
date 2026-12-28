import type { VersionItem } from '../guidelineTracking/checklistVersionRepository.js'
import { plainWords } from './places.js'

/** When a question may count as asking for a new rule already. "It fits with the question" is not enough: the rule would be lost unseen. */

export const COVERED_TEST =
  'A question asks for a new rule only when a service that breaks the new rule must get a "No" on that question. To be about the same subject, or to agree with the rule, is not enough.'

/** One word stands in any question. */
const MIN_WORDS = 2

/** Whether these words really stand in the question, in a row. */
export function asksInWords(item: Pick<VersionItem, 'itemDescription' | 'itemName' | 'helpText'>, words: string): boolean {
  const wanted = plainWords(words)
  return wanted.length >= MIN_WORDS && [item.itemDescription, item.itemName, item.helpText].some((text) => ` ${plainWords(text ?? '').join(' ')} `.includes(` ${wanted.join(' ')} `))
}
