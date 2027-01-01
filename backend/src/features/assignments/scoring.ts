/** Which items, answers and final answers a score is made of, and for whom. */
import { countedAnswers, itemsFor } from './counting.js'
import type { StoredWork } from './repository.js'
import type { AnswerRef } from './types.js'

export interface ScoreBasis {
  /** An auditor's own part, before approval. Otherwise the whole project. */
  ownPart: boolean
  includes(itemId: string): boolean
  answers<R extends AnswerRef>(rows: readonly R[]): R[]
}

/** `viewerId`: who reads the score. Without it, the score is the project's. */
export function scoreBasis(work: StoredWork | undefined, viewerId?: string): ScoreBasis {
  if (!work?.divided) return { ownPart: false, includes: () => true, answers: (rows) => [...rows] }
  const ownPart = viewerId !== undefined && viewerId !== work.headAuditorId && work.submissionStatus !== 'approved'
  if (!ownPart) return { ownPart, includes: () => true, answers: (rows) => countedAnswers(rows, work) }
  const own = itemsFor(work, viewerId) ?? new Set<string>()
  return {
    ownPart,
    includes: (itemId) => own.has(itemId),
    answers: (rows) => countedAnswers(rows, work).filter((r) => r.userId === viewerId),
  }
}
