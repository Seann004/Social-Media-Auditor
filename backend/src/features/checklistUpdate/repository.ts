import type { UpdateResult } from './types.js'

export type UpdateKind = 'update' | 'create'
export type UpdateStatus = 'running' | 'review' | 'saved' | 'nothing_changed' | 'discarded' | 'failed' | 'stopped'

/** One checklist update made with AI. Kept with its reasons, also after the PDFs it compared are deleted. */
export interface UpdateRow {
  id: string
  guidelineId: string
  kind: UpdateKind
  /** The PDF the checklist was made from. Null for a new checklist, and the id once that PDF is deleted. */
  fromVersionId: string | null
  fromVersionNo: number | null
  fromLabel: string | null
  toVersionId: string | null
  toVersionNo: number
  toLabel: string | null
  status: UpdateStatus
  /** Why it failed or stopped. */
  reason: string | null
  result: UpdateResult | null
  costUsd: number | null
  startedBy: string | null
  startedAt: string
  /** The server that works on it says so every few seconds. */
  beatAt: string
  finishedAt: string | null
}

/** What hangs on a library question. */
export interface Usage {
  /** Confirmed links to questions of other guidelines. */
  links: number
  /** Audits that copied the question. */
  audits: number
}

/** The guideline has an update that runs or waits for its review. */
export class UpdateOpenError extends Error {
  constructor() {
    super('This guideline has an open checklist update.')
    this.name = 'UpdateOpenError'
  }
}

export interface UpdateRepository {
  /** Throws UpdateOpenError when the guideline has one that runs or waits for its review. */
  insert(row: UpdateRow): Promise<void>
  latest(guidelineId: string): Promise<UpdateRow | null>
  /** Changes an update that still has this status. Says whether it did. */
  patch(id: string, patch: Partial<UpdateRow>, whileStatus: UpdateStatus): Promise<boolean>
  /** Changes the running updates whose last beat is before this time. Returns how many. */
  stopSilent(before: string, patch: Partial<UpdateRow>): Promise<number>
  /** True when an update that runs or waits for its review compares this PDF. */
  isPdfInUse(versionId: string): Promise<boolean>
  usageOf(itemIds: readonly string[]): Promise<Map<string, Usage>>
}
