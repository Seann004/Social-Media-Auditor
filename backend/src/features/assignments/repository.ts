import type { ChangeEffects, ProjectWork, WorkChange, WorkItem, AnswerRef } from './types.js'

export interface StoredWork extends ProjectWork {
  projectId: string
  headAuditorId: string | null
  submissionStatus: string
  /** When each submitted part came in, by auditor. */
  submittedAt: Readonly<Record<string, string>>
}

/** An item as the Assign work tab lists it. */
export interface ListedItem extends WorkItem {
  code: string | null
  reference: string | null
  text: string
}

export interface WorkRepository {
  /** Null on a database without migration 022: the project counts as undivided. */
  load(projectId: string): Promise<StoredWork | null>
  /** The same for many projects at once, by project. Those without an entry count as undivided. */
  loadMany(projectIds: readonly string[]): Promise<ReadonlyMap<string, StoredWork>>
  /** Every item of the project, also those that are off. */
  items(projectId: string): Promise<ListedItem[]>
  answers(projectId: string): Promise<AnswerRef[]>
  /** Items with a final answer of the head auditor. */
  settled(projectId: string): Promise<string[]>
  /** Items whose final answer must be settled again. */
  toLookAt(projectId: string): Promise<string[]>
  members(projectId: string): Promise<string[]>
  /** Gives the new revision. Throws a WorkError when the project changed or is locked. */
  save(projectId: string, by: string, revision: number, change: WorkChange, effects: ChangeEffects): Promise<number>
  /** Turns one item on or off. Its answers and its auditors are kept. */
  switchItem(item: WorkItem, on: boolean): Promise<void>
  assign(projectId: string, itemId: string, userIds: readonly string[]): Promise<void>
  /** Takes the items and the submitted part of these auditors away. */
  dropAuditors(projectId: string, userIds: readonly string[]): Promise<void>
  /** The head auditor must settle the final answers of these items again. Items without one are left alone. */
  lookAgain(projectId: string, itemIds: readonly string[]): Promise<void>
  submissionStatus(projectId: string): Promise<string>
  submitPart(projectId: string, userId: string): Promise<void>
  reopenParts(projectId: string, userIds: readonly string[]): Promise<void>
  /** Moves an open project to review, and says whether it did: not when its work changed since it was read. */
  moveToReview(work: StoredWork): Promise<boolean>
  /** Makes a save from a page opened before now be refused. */
  raiseRevision(projectId: string, from: number): Promise<void>
}

/** Something about the work that the person can put right. `status` is the answer's HTTP status. */
export class WorkError extends Error {
  constructor(message: string, readonly status: 400 | 403 | 404 | 409) {
    super(message)
    this.name = 'WorkError'
  }
}

export const WORK_ERRORS = {
  unavailable: () => new WorkError('Assigning work is not available on this server yet.', 409),
  locked: () => new WorkError("This audit is waiting for review or approved, so its work can't be changed.", 409),
  changed: () => new WorkError('Someone changed the work meanwhile. Reload to see it.', 409),
  unknownItem: () => new WorkError('One of these items is not in this project.', 400),
  unknownAuditor: () => new WorkError('One of these people is not an auditor on this project.', 400),
  alreadySubmitted: () => new WorkError('This audit has already been submitted for review.', 409),
  nothingAssigned: () => new WorkError('Nothing is assigned to you in this project.', 409),
  unanswered: () => new WorkError('Answer every item assigned to you before you submit.', 409),
  notApprovable: (items: number) => new WorkError(`This audit can't be approved yet: ${items} ${items === 1 ? 'item still needs' : 'items still need'} an answer or your final answer.`, 409),
  partUnanswered: () => new WorkError("This audit can't be approved yet: an auditor hasn't answered every item assigned to them. Send their part back.", 409),
  notFound: () => new WorkError('Project not found', 404),
  membersLocked: () => new WorkError("This audit is waiting for review or approved, so its auditors can't be removed.", 409),
} as const
