import type { ChecklistItem } from '../../types'

const TRACE_MARK = '[TRACEABILITY]'

/** An item's guidance and clause wording. Older items keep both in one field, parted by a mark; `withLegacy` reads that too. */
export function itemDetails(item: Pick<ChecklistItem, 'helpText' | 'verbatimClauseText' | 'feature'> | null, withLegacy = true): { help: string; clause: string } {
  const text = withLegacy ? item?.feature ?? '' : ''
  const at = text.indexOf(TRACE_MARK)
  const legacyHelp = at === -1 ? text : text.slice(0, at).trim()
  const legacyClause = at === -1 ? '' : text.slice(at + TRACE_MARK.length).trim()
  return { help: item?.helpText || legacyHelp, clause: item?.verbatimClauseText || legacyClause }
}
