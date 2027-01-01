/** The items of one auditor, with their own answer and everyone else's. */
import type { AuditResponse, ChecklistItem, ChecklistItemStatus } from '../../types'
import type { Assignment } from '../assignments/types'
import type { AuditorSummary } from './types'

/** An auditor's results show once they submitted. Someone who was removed submits nothing any more. */
export const hasResults = (auditor: AuditorSummary): boolean => auditor.status === 'submitted' || !auditor.onProject

export interface AuditorItem {
  item: ChecklistItem
  /** Undefined while they have not answered. */
  mine: AuditResponse | undefined
  /** The answers of others that count. */
  others: AuditResponse[]
}

export interface Project {
  projectId: string
  items: readonly ChecklistItem[]
  answers: Readonly<Record<string, AuditResponse[]>>
  divided: boolean
  assignments: readonly Assignment[]
}

/** Their items, and those they answered that are no longer theirs. */
export function itemsOf({ projectId, items, answers, divided, assignments }: Project, userId: string, onProject: boolean): AuditorItem[] {
  const own = new Set(assignments.filter((a) => a.userId === userId).map((a) => a.itemId))
  const isOwn = (itemId: string): boolean => onProject && (!divided || own.has(itemId))
  return items.flatMap((item) => {
    const people = (answers[`${projectId}__${item.id}`] ?? []).filter((r) => !r.filledByAi && r.status !== 'not_started')
    const mine = people.find((r) => r.auditorId === userId)
    if (!mine && !isOwn(item.id)) return []
    return [{ item, mine, others: people.filter((r) => r.auditorId !== userId && !r.notCounted) }]
  })
}

export interface Filters {
  /** Empty: every guideline. */
  guidelineId: string
  /** Empty: every answer. */
  status: ChecklistItemStatus | ''
}

export const NO_FILTERS: Filters = { guidelineId: '', status: '' }

export const matching = (list: readonly AuditorItem[], { guidelineId, status }: Filters): AuditorItem[] =>
  list.filter(({ item, mine }) => (guidelineId === '' || item.guidelineId === guidelineId) && (status === '' || (mine?.status ?? 'not_started') === status))

export interface Section {
  key: string
  guidelineId: string
  name: string
  items: AuditorItem[]
}

export function sectionsOf(list: readonly AuditorItem[]): Section[] {
  const keyOf = ({ item }: AuditorItem): string => `${item.guidelineId}|${item.category}`
  return [...new Set(list.map(keyOf))].map((key) => {
    const items = list.filter((entry) => keyOf(entry) === key)
    return { key, guidelineId: items[0].item.guidelineId, name: items[0].item.category, items }
  })
}
