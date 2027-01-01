// The rules of the auditor's checklist: which items a filter shows, what a closed line says, and what comes next.
import type { ChecklistItem, ChecklistItemStatus } from '../../../types'
import { RESULT_LABEL, categoryKey, hasAnswer, toAnswerStatus } from '../../evidence/state'
import type { AnswerStatus, SuggestedResult } from '../../evidence/types'

/** One checklist item with everything its line and the filters need. */
export interface ListEntry {
  item: ChecklistItem
  status: ChecklistItemStatus | undefined
  isAnswered: boolean
  isSentBack: boolean
  /** An answer from an earlier audit waits for Use answer or Dismiss. */
  hasEarlierAnswer: boolean
  isFlaggedByAi: boolean
  isFilledByAi: boolean
  suggested: SuggestedResult | null
}

export interface SectionRef {
  guidelineId: string
  category: string
}

export type ItemFilter = 'all' | 'unanswered' | 'flagged' | 'earlier' | 'ai_flagged' | 'ai_filled'

export type LineMark =
  | { kind: 'sent_back' | 'flagged' | 'suggestion'; label: string }
  | { kind: 'answer'; label: string; status: AnswerStatus }

const MATCHES: Readonly<Record<ItemFilter, (entry: ListEntry) => boolean>> = {
  all: () => true,
  unanswered: (e) => !e.isAnswered,
  flagged: (e) => e.status === 'needs_review',
  earlier: (e) => e.hasEarlierAnswer,
  ai_flagged: (e) => e.isFlaggedByAi,
  ai_filled: (e) => e.isFilledByAi,
}

const FILTERS = Object.keys(MATCHES) as ItemFilter[]
const ALWAYS_SHOWN: readonly ItemFilter[] = ['all', 'unanswered']

/** In a divided project a flag is an answer and the AI's is not; otherwise it is the other way round. */
export function countsAsAnswered(answer: { status: ChecklistItemStatus; filledByAi?: boolean } | undefined, isDividedPart: boolean): boolean {
  if (!answer || answer.status === 'not_started') return false
  return isDividedPart ? answer.filledByAi !== true : answer.status !== 'needs_review'
}

export function entriesFor(entries: readonly ListEntry[], filter: ItemFilter): ListEntry[] {
  return entries.filter(MATCHES[filter])
}

export function filterCounts(entries: readonly ListEntry[]): Record<ItemFilter, number> {
  return Object.fromEntries(FILTERS.map((f) => [f, entriesFor(entries, f).length])) as Record<ItemFilter, number>
}

/** The choices worth showing. The chosen one stays, so the list never loses its heading when its last item goes. */
export function visibleFilters(counts: Record<ItemFilter, number>, chosen: ItemFilter): ItemFilter[] {
  return FILTERS.filter((f) => ALWAYS_SHOWN.includes(f) || f === chosen || counts[f] > 0)
}

export function lineMark(entry: ListEntry): LineMark | null {
  if (entry.isSentBack) return { kind: 'sent_back', label: 'Sent back' }
  if (entry.status === 'needs_review') return { kind: 'flagged', label: 'Flagged' }
  if (hasAnswer(entry.status)) {
    const status = entry.status as AnswerStatus
    return { kind: 'answer', label: RESULT_LABEL[status], status }
  }
  if (entry.suggested) return { kind: 'suggestion', label: `AI: ${RESULT_LABEL[toAnswerStatus(entry.suggested)]}` }
  return null
}

/** The first item without an answer after the current one, going back round to the start. Null when no other is left. */
export function nextUnanswered(entries: readonly ListEntry[], currentId: string | null): ListEntry | null {
  const at = entries.findIndex((e) => e.item.id === currentId)
  const round = [...entries.slice(at + 1), ...entries.slice(0, Math.max(at, 0))]
  return round.find((e) => !e.isAnswered) ?? null
}

/** The sections as the list beside the checklist groups them: those that share a first part ("A > B") stand together. */
export function sectionOrder(sections: readonly SectionRef[]): SectionRef[] {
  const groupOf = (s: SectionRef) => categoryKey(s.guidelineId, s.category.split(' > ')[0])
  return [...new Set(sections.map(groupOf))].flatMap((group) => sections.filter((s) => groupOf(s) === group))
}

/** The items in the order the sections list them. An item whose section is not listed is left out. */
export function inListOrder(items: readonly ChecklistItem[], sections: readonly SectionRef[]): ChecklistItem[] {
  const keys = [...new Set(sections.map((s) => categoryKey(s.guidelineId, s.category)))]
  return keys.flatMap((key) => items.filter((i) => categoryKey(i.guidelineId, i.category) === key))
}

export interface SectionGroup {
  key: string
  guidelineId: string
  category: string
  entries: ListEntry[]
}

export function groupBySection(entries: readonly ListEntry[]): SectionGroup[] {
  return entries.reduce<SectionGroup[]>((groups, entry) => {
    const { guidelineId, category } = entry.item
    const key = categoryKey(guidelineId, category)
    return groups.some((g) => g.key === key)
      ? groups.map((g) => (g.key === key ? { ...g, entries: [...g.entries, entry] } : g))
      : [...groups, { key, guidelineId, category, entries: [entry] }]
  }, [])
}
