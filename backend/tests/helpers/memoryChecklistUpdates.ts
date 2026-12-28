// In-memory stand-in for the checklist updates, with the database's rule: one open update per guideline.
import { UpdateOpenError, type UpdateRepository, type UpdateRow } from '../../src/features/checklistUpdate/repository.js'

const isOpen = (row: UpdateRow) => row.status === 'running' || row.status === 'review'

export function createMemoryChecklistUpdates(): { repo: UpdateRepository; rows: UpdateRow[] } {
  const rows: UpdateRow[] = []
  const repo: UpdateRepository = {
    insert: async (row) => {
      if (rows.some((r) => r.guidelineId === row.guidelineId && isOpen(r))) throw new UpdateOpenError()
      rows.push(structuredClone(row))
    },
    latest: async (guidelineId) => structuredClone(rows.filter((r) => r.guidelineId === guidelineId).at(-1) ?? null),
    patch: async (id, patch, whileStatus) => {
      const at = rows.findIndex((r) => r.id === id && r.status === whileStatus)
      if (at === -1) return false
      rows[at] = structuredClone({ ...rows[at], ...patch })
      return true
    },
    stopSilent: async (before, patch) => {
      const lost = rows.filter((r) => r.status === 'running' && r.result === null && r.beatAt < before)
      lost.forEach((r) => Object.assign(r, patch))
      return lost.length
    },
    isPdfInUse: async (versionId) => rows.some((r) => isOpen(r) && (r.fromVersionId === versionId || r.toVersionId === versionId)),
    usageOf: async (itemIds) => new Map(itemIds.map((id) => [id, { links: 2, audits: 1 }])),
  }
  return { repo, rows }
}
