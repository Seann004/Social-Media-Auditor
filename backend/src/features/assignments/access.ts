import { itemsFor } from './counting.js'
import type { ProjectWork } from './types.js'

export class NotAssignedError extends Error {
  constructor(message = 'This item is not assigned to you any more.') {
    super(message)
    this.name = 'NotAssignedError'
  }
}

export class PartSubmittedError extends Error {
  constructor(message = 'You have submitted your part. Ask the head auditor to send it back.') {
    super(message)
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
