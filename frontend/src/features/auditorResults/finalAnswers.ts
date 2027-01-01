/** The items the head auditor settles: where submitted answers differ or are flagged, and those already settled. */
import type { ResolutionInfo } from '../../store/useStore'
import type { AuditResponse, ChecklistItem, ChecklistItemStatus } from '../../types'

export interface ItemToSettle {
  item: ChecklistItem
  answers: AuditResponse[]
  /** The final answer given before, if any. */
  earlier: ResolutionInfo | undefined
}

export interface SettleInput {
  projectId: string
  items: readonly ChecklistItem[]
  answers: Readonly<Record<string, AuditResponse[]>>
  finalAnswers: Readonly<Record<string, ResolutionInfo>>
  /** The auditors' answers as one: 'needs_review' where they differ or one is flagged. */
  groupStatusOf: (itemId: string) => ChecklistItemStatus | undefined
  isSubmitted: (userId: string) => boolean
  /** In a project that is not divided, nobody can submit before such an item is settled, so it doesn't wait for that. */
  divided: boolean
}

export function itemsToSettle({ projectId, items, answers, finalAnswers, groupStatusOf, isSubmitted, divided }: SettleInput): { open: ItemToSettle[]; settled: ItemToSettle[] } {
  const entries = items.map((item): ItemToSettle => {
    const key = `${projectId}__${item.id}`
    return { item, answers: (answers[key] ?? []).filter((r) => !r.notCounted && r.status !== 'not_started'), earlier: finalAnswers[key] }
  })
  const allIn = (entry: ItemToSettle): boolean => !divided || entry.answers.every((r) => r.filledByAi || isSubmitted(r.auditorId))
  const isOpen = ({ item, earlier }: ItemToSettle): boolean => (earlier ? earlier.lookAgain === true : groupStatusOf(item.id) === 'needs_review')
  return {
    open: entries.filter((e) => isOpen(e) && allIn(e)),
    settled: entries.filter((e) => e.earlier !== undefined && !e.earlier.lookAgain),
  }
}
