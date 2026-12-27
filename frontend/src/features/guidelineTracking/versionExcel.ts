import type { ChecklistItem, Guideline } from '../../types'
import { exportGuidelineToExcel } from '../guidelines/exportExcel'
import { fetchChecklistVersionItems } from './api'
import type { VersionQuestion } from './types'

const orUndefined = (value: string | null): string | undefined => value ?? undefined

/** A version's question as the Excel export reads a checklist item. */
export function asChecklistItem(guidelineId: string, q: VersionQuestion): ChecklistItem {
  return {
    id: q.itemId, guidelineId, category: q.category, text: q.itemDescription, severity: q.severity,
    reference: orUndefined(q.reference), itemName: orUndefined(q.itemName), itemCode: orUndefined(q.itemCode), rowType: orUndefined(q.rowType),
    helpText: orUndefined(q.helpText), verbatimClauseText: orUndefined(q.verbatimClauseText), answerOptions: orUndefined(q.answerOptions),
    evidenceSource: orUndefined(q.evidenceSource),
  }
}

/** Downloads one saved checklist version as Excel, named with its number. */
export async function exportChecklistVersion(guideline: Guideline, versionId: string): Promise<void> {
  const { number, items } = await fetchChecklistVersionItems(guideline.id, versionId)
  await exportGuidelineToExcel({ ...guideline, version: number }, items.map((q) => asChecklistItem(guideline.id, q)))
}
