/** Who has a part in a divided project, worked out from what the head auditor sees. */
import type { HeadWork } from './types'

export interface PartsLeft {
  /** Everyone with something to do. */
  holders: string[]
}

export function partsLeft({ items, assignments }: HeadWork): PartsLeft {
  const on = new Set(items.filter((i) => i.on).map((i) => i.itemId))
  return { holders: [...new Set(assignments.filter((a) => on.has(a.itemId)).map((a) => a.userId))] }
}
