import type { VersionItem } from '../guidelineTracking/checklistVersionRepository.js'
import { tidyCategories, type Draft } from '../guidelineTracking/checklistVersions.js'
import type { Decision, QuestionDecision, UpdateResult } from './types.js'

/** What an admin decides in the review, done to the draft and to the kept result. */

/** Puts a question back behind the question that stood before it. */
function putBack(items: readonly VersionItem[], item: VersionItem, order: readonly string[]): VersionItem[] {
  if (items.some((i) => i.itemId === item.itemId)) return items.map((i) => (i.itemId === item.itemId ? item : i))
  const earlier = new Set(order.slice(0, order.indexOf(item.itemId)))
  const at = items.reduce((last, i, index) => (earlier.has(i.itemId) ? index + 1 : last), 0)
  return [...items.slice(0, at), item, ...items.slice(at)]
}

/** The draft with this question as it was before the update, or without it when there was none. */
export function withQuestion(draft: Draft, latest: Draft, itemId: string, question: VersionItem | null, order: readonly string[]): Draft {
  const items = question ? putBack(draft.items, question, order) : draft.items.filter((i) => i.itemId !== itemId)
  // In the order of the saved checklist, so that undoing everything leaves no difference.
  const known = [...latest.categories, ...draft.categories.filter((c) => !latest.categories.includes(c))]
  return { items, categories: tidyCategories(known, items) }
}

export const withDecision = (result: UpdateResult, itemId: string, decision: Decision): UpdateResult =>
  ({ ...result, questions: result.questions.map((q) => (q.itemId === itemId ? { ...q, decision } : q)) })

export const canUndo = (q: QuestionDecision): boolean => q.decision === 'applied' && (q.kind === 'changed' || q.kind === 'clause_updated' || q.kind === 'new')
export const isUndecided = (q: QuestionDecision): boolean => q.decision === 'waiting'

const sameQuestion = (a: VersionItem, b: VersionItem) => JSON.stringify(a) === JSON.stringify(b)
export const changesNothing = ({ was, now }: QuestionDecision): boolean => was !== null && now !== null && sameQuestion(was, now)

/** Whether an admin has something to look at: a changed question, or something that Claude did not judge. */
export const needsReview = ({ questions, outcomes }: UpdateResult): boolean =>
  !questions.every(changesNothing) || questions.some((q) => q.notJudged) || outcomes.some((o) => o.outcome === 'not_judged')

/** Whether the checklist still differs through this update, or an admin still has to decide. */
export const isLeft = (q: QuestionDecision): boolean =>
  isUndecided(q) || q.decision === 'removed' || (q.decision === 'applied' && !changesNothing(q))
