/** Which answers count, and which ones a person may see. An undivided project is never limited. */
import type { AnswerRef, ProjectWork, Viewer } from './types.js'

const pairKey = (itemId: string, userId: string): string => `${itemId}|${userId}`

const assignedPairs = (work: ProjectWork): ReadonlySet<string> => new Set(work.assignments.map((a) => pairKey(a.itemId, a.userId)))

/** The answers that count towards a score. In a divided project: those of the assigned auditors, never the AI's. */
export function countedAnswers<R extends AnswerRef>(rows: readonly R[], work: ProjectWork): R[] {
  if (!work.divided) return [...rows]
  const assigned = assignedPairs(work)
  return rows.filter((r) => !r.filledByAi && assigned.has(pairKey(r.itemId, r.userId)))
}

/** Marks the answers that don't count, so that whoever shows them can set them aside. */
export function markUncounted<R extends AnswerRef>(rows: readonly R[], work: ProjectWork): (R & { counts?: false })[] {
  const counted = new Set(countedAnswers(rows, work))
  return rows.map((r) => (counted.has(r) ? r : { ...r, counts: false as const }))
}

/** The items an auditor does. Null: every item. */
export function itemsFor(work: ProjectWork, userId: string): ReadonlySet<string> | null {
  if (!work.divided) return null
  return new Set(work.assignments.filter((a) => a.userId === userId).map((a) => a.itemId))
}

/** Until approval, an auditor of a divided project gets only their own answers, and the AI's on their own items. */
export function hideOthersAnswers<R extends AnswerRef>(rows: readonly R[], viewer: Viewer, work: ProjectWork, submissionStatus: string): R[] {
  const own = itemsFor(work, viewer.userId)
  if (viewer.isHead || own === null || submissionStatus === 'approved') return [...rows]
  return rows.filter((r) => own.has(r.itemId) && (r.filledByAi || r.userId === viewer.userId))
}
