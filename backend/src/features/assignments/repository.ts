import type { ChangeEffects, ProjectWork, WorkChange, WorkItem, AnswerRef } from './types.js'

export interface StoredWork extends ProjectWork {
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
  /** Every item of the project, also those that are off. */
  items(projectId: string): Promise<ListedItem[]>
  answers(projectId: string): Promise<AnswerRef[]>
  /** Items with a final answer of the head auditor. */
  settled(projectId: string): Promise<string[]>
  members(projectId: string): Promise<string[]>
  /** Gives the new revision. Throws a WorkError when the project changed or is locked. */
  save(projectId: string, by: string, revision: number, change: WorkChange, effects: ChangeEffects): Promise<number>
  assign(projectId: string, itemId: string, userIds: readonly string[]): Promise<void>
  /** Takes the items and the submitted part of these auditors away. */
  dropAuditors(projectId: string, userIds: readonly string[]): Promise<void>
  /** The head auditor must settle the final answers of these items again. Items without one are left alone. */
  lookAgain(projectId: string, itemIds: readonly string[]): Promise<void>
  submitPart(projectId: string, userId: string): Promise<void>
  reopenParts(projectId: string, userIds: readonly string[]): Promise<void>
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
  notFound: () => new WorkError('Project not found', 404),
  membersLocked: () => new WorkError("This audit is waiting for review or approved, so its auditors can't be removed.", 409),
} as const
