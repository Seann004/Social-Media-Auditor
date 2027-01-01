/** What one person may change and see in a divided project. An undivided one has no limits. */
import { hideOthersAnswers, itemsFor, markUncounted } from './counting.js'
import { WorkError, type StoredWork } from './repository.js'
import type { AnswerRef, ProjectWork } from './types.js'

const APPROVED = 'approved'

export class NotAssignedError extends WorkError {
  constructor(message = 'This item is not assigned to you any more.') {
    super(message, 403)
    this.name = 'NotAssignedError'
  }
}

export class PartSubmittedError extends WorkError {
  constructor(message = 'You have submitted your part. Ask the head auditor to send it back.') {
    super(message, 409)
    this.name = 'PartSubmittedError'
  }
}

/** Throws when this auditor may not change their answer to the item. */
export function checkMayAnswer(work: ProjectWork, itemId: string, userId: string): void {
  const own = itemsFor(work, userId)
  if (own === null) return
  if (!own.has(itemId)) throw new NotAssignedError()
  if (work.submittedBy.includes(userId)) throw new PartSubmittedError()
}

/** An auditor's own part of a project, for the AI checks they start. */
export interface OwnPart {
  /** Null: every item. */
  itemIds: ReadonlySet<string> | null
  /** Those of them that another auditor does too. */
  sharedItemIds: ReadonlySet<string>
  submitted: boolean
  /** False until approval for an auditor of a divided project. */
  seesWhole: boolean
}

export function ownPartOf(work: StoredWork | null, userId: string): OwnPart {
  if (!work?.divided || userId === work.headAuditorId) return { itemIds: null, sharedItemIds: new Set(), submitted: false, seesWhole: true }
  const itemIds = itemsFor(work, userId) ?? new Set<string>()
  const others = work.assignments.filter((a) => a.userId !== userId && itemIds.has(a.itemId))
  return {
    itemIds,
    sharedItemIds: new Set(others.map((a) => a.itemId)),
    submitted: work.submittedBy.includes(userId),
    seesWhole: work.submissionStatus === APPROVED,
  }
}

/** What a person may be sent of a project. */
export interface ProjectView {
  items<T extends { itemId: string }>(items: readonly T[]): T[]
  answers<R extends AnswerRef>(rows: readonly R[]): R[]
  /** The same, with a mark on those that don't count towards the score. */
  results<R extends AnswerRef>(rows: readonly R[]): (R & { counts?: false })[]
  /** False until approval for an auditor of a divided project: final answers and the project's own scores stay away. */
  seesWhole: boolean
}

const SEES_ALL: ProjectView = { items: (items) => [...items], answers: (rows) => [...rows], results: (rows) => [...rows], seesWhole: true }

export function viewOf(work: StoredWork | null, userId: string): ProjectView {
  if (!work?.divided) return SEES_ALL
  if (userId === work.headAuditorId || work.submissionStatus === APPROVED) return { ...SEES_ALL, results: (rows) => markUncounted(rows, work) }
  const own = itemsFor(work, userId) ?? new Set<string>()
  const answers = <R extends AnswerRef>(rows: readonly R[]): R[] => hideOthersAnswers(rows, { userId, isHead: false }, work, work.submissionStatus)
  return {
    items: (items) => items.filter((i) => own.has(i.itemId)),
    answers,
    results: (rows) => markUncounted(answers(rows), work),
    seesWhole: false,
  }
}
