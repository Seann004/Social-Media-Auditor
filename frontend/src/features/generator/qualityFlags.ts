/** The short flags shown on each item of a Full document result, worked out from the run's quality report. */
import type { QualityReport } from './wholeDocumentApi'

export interface FlagItem {
  id: string
  itemCode: string
  category: string
}

/** How many repeated items a chip names before it only counts the rest. */
const REPEATS_SHOWN = 3

function repeatChip(codes: readonly string[]): string {
  const rest = codes.length - REPEATS_SHOWN
  return `May repeat ${codes.slice(0, REPEATS_SHOWN).join(', ')}${rest > 0 ? ` +${rest}` : ''}`
}

/** The chips for each flagged item, keyed by item id; items with nothing to flag are left out. */
export function qualityFlags(report: QualityReport, items: readonly FlagItem[]): Map<string, string[]> {
  const codeOf = new Map(items.map((item) => [item.id, item.itemCode]))
  const severalThings = new Set(report.severalThings)
  const oneItem = new Set(report.categories.oneItem)

  const repeatsOf = new Map<string, string[]>()
  for (const { first, second } of report.repeats) {
    repeatsOf.set(first, [...(repeatsOf.get(first) ?? []), second])
    repeatsOf.set(second, [...(repeatsOf.get(second) ?? []), first])
  }
  const listSizeOf = new Map(report.splitLists.flatMap((list) => list.map((id) => [id, list.length] as const)))

  const flags = new Map<string, string[]>()
  for (const item of items) {
    const repeated = [...new Set(repeatsOf.get(item.id) ?? [])].map((id) => codeOf.get(id) ?? '')
    const listSize = listSizeOf.get(item.id)
    const chips = [
      severalThings.has(item.id) ? 'May ask several things' : null,
      repeated.length > 0 ? repeatChip(repeated) : null,
      listSize !== undefined ? `One of ${listSize} checks from one list` : null,
      oneItem.has(item.category) ? 'Only check in its section' : null,
    ].filter((chip): chip is string => chip !== null)
    if (chips.length > 0) flags.set(item.id, chips)
  }
  return flags
}
