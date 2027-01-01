/** Whose part of a divided project is in, worked out from what the head auditor sees. */
import type { HeadWork } from './types'

export interface PartsLeft {
  /** Everyone with something to do. */
  holders: string[]
  /** Those of them whose part is not in yet. */
  waitingFor: string[]
  /** Items that are on and that nobody does. */
  unassigned: number
}

export function partsLeft({ items, assignments, submittedBy }: HeadWork): PartsLeft {
  const on = new Set(items.filter((i) => i.on).map((i) => i.itemId))
  const taken = assignments.filter((a) => on.has(a.itemId))
  const holders = [...new Set(taken.map((a) => a.userId))]
  return {
    holders,
    waitingFor: holders.filter((userId) => !submittedBy.includes(userId)),
    unassigned: on.size - new Set(taken.map((a) => a.itemId)).size,
  }
}
