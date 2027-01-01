import type { SendBackRow } from './types'

/** One question sent back, with every note on it. */
export interface SentBackGroup {
  itemId: string
  /** True while any note on it still waits for a new answer. */
  waiting: boolean
  /** Newest first. */
  notes: SendBackRow[]
}

const newestFirst = (a: SendBackRow, b: SendBackRow): number => b.sentAt.localeCompare(a.sentAt)

/** The questions sent back, those still waiting first, each by its newest note. */
export function groupSentBack(rows: readonly SendBackRow[]): SentBackGroup[] {
  const byItem = new Map<string, SendBackRow[]>()
  for (const row of rows) byItem.set(row.itemId, [...(byItem.get(row.itemId) ?? []), row])
  return [...byItem.entries()]
    .map(([itemId, notes]) => ({ itemId, waiting: notes.some((n) => n.answeredAt === null), notes: [...notes].sort(newestFirst) }))
    .sort((a, b) => Number(b.waiting) - Number(a.waiting) || newestFirst(a.notes[0], b.notes[0]))
}

/** How many questions still wait for a new answer, each counted once. */
export const waitingQuestions = (rows: readonly SendBackRow[]): number =>
  new Set(rows.filter((r) => r.answeredAt === null).map((r) => r.itemId)).size
