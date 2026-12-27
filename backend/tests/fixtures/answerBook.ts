import type { AnswerRow, AuditData, EvidenceImage } from '../../src/features/evidence/auditData.js'
import { latestDecisionPerItem } from '../../src/features/evidence/decisions.js'
import type { EvidenceRepository } from '../../src/features/evidence/repository.js'

export interface BookRow extends AnswerRow {
  images: EvidenceImage[]
}

/** The project's answers in memory, kept by the same rules as the audit tables: who holds a row, and whose it counts as. */
export interface AnswerBook extends Pick<AuditData, 'listAnswers' | 'fillAnswer' | 'withdrawFill'> {
  rows: BookRow[]
  /** A person's own answer to an item. */
  personAnswers(itemId: string, result: AnswerRow['result'], userId?: string): void
}

export function createAnswerBook(repo: Pick<EvidenceRepository, 'listDecisions'>, holderId: string): AnswerBook {
  const isTheFill = (row: BookRow, itemId: string, findings: string | null): boolean => row.itemId === itemId && row.userId === holderId && row.findings === findings && row.notes === null
  const book: AnswerBook = {
    rows: [],
    personAnswers(itemId, result, userId = 'u-aud') {
      book.rows = [...book.rows, { itemId, userId, guidelineId: 'g1', result, notes: null, findings: null, images: [], filledByAi: false }]
    },
    async listAnswers(projectId) {
      const latest = latestDecisionPerItem(await repo.listDecisions(projectId))
      return book.rows.map(({ images: _images, ...row }) => ({ ...row, filledByAi: row.userId === holderId && latest.get(row.itemId)?.origin === 'auto_fill' }))
    },
    async fillAnswer({ itemId, guidelineId, result, findings, images, replacing }) {
      const row: BookRow = { itemId, userId: holderId, guidelineId, result, notes: null, findings, images, filledByAi: true }
      if (replacing) {
        const isThere = book.rows.some((r) => isTheFill(r, itemId, replacing.findings))
        book.rows = book.rows.map((r) => (isTheFill(r, itemId, replacing.findings) ? row : r))
        return isThere
      }
      if (book.rows.some((r) => r.itemId === itemId)) return false
      book.rows = [...book.rows, row]
      return true
    },
    async withdrawFill({ itemId, findings }) {
      const left = book.rows.filter((r) => !isTheFill(r, itemId, findings))
      const isTaken = left.length < book.rows.length
      book.rows = left
      return isTaken
    },
  }
  return book
}
