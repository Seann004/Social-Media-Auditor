import type { AnswerRef, Assignment, ProjectWork, WorkItem } from '../../../../src/features/assignments/types.js'

export const ALI = 'ali'
export const MEI = 'mei'
export const HEAD = 'head'

export const gives = (userId: string, ...itemIds: string[]): Assignment[] => itemIds.map((itemId) => ({ itemId, userId }))
export const answers = (userId: string, ...itemIds: string[]): AnswerRef[] => itemIds.map((itemId) => ({ itemId, userId, filledByAi: false }))
export const byAi = (...itemIds: string[]): AnswerRef[] => itemIds.map((itemId) => ({ itemId, userId: HEAD, filledByAi: true }))
export const item = (itemId: string, over: Partial<WorkItem> = {}): WorkItem => ({ itemId, guidelineId: 'g1', category: 'A', on: true, ...over })
export const divided = (assignments: readonly Assignment[], submittedBy: readonly string[] = []): ProjectWork => ({ divided: true, revision: 1, assignments, submittedBy })
export const UNDIVIDED: ProjectWork = { divided: false, revision: 0, assignments: [], submittedBy: [] }
