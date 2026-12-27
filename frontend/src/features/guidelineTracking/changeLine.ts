import { placeOf } from './marks'
import { matchingPlace } from './scrollSync'
import type { Change, VersionComparison } from './types'

/** What happened to a change's text and where, in one line. */
export function changeLine({ type, parts, before, after }: Change): string {
  const [old, now] = [before?.page, after?.page]
  const pages = old === now ? `page ${now}` : `page ${old} → page ${now}`
  if (type === 'added') return `New in the newer version · page ${now}`
  if (type === 'removed') return `No longer in the newer version · page ${old}`
  if (type === 'modified') return `Reworded · ${pages}`
  if (parts.some((part) => part.op !== 'same')) return `Moved and reworded: ${pages}`
  return old === now ? `Moved within page ${now}` : `Moved from page ${old} to page ${now}`
}

/** Where a change stands in the newer version. Removed text stands where it used to be. */
function placeInNewer(change: Change, { rows, anchors, before, after }: VersionComparison): number {
  const own = placeOf(change, 'after')
  if (own !== null) return own
  const caret = change.carets?.find((c) => c.side === 'after')
  if (caret) return caret.page - 1 + caret.y
  const row = rows?.find((r) => r.changeId === change.id)
  return row ? row.after.from : matchingPlace(anchors, { before: before.pageCount, after: after.pageCount }, 'before', placeOf(change, 'before') ?? 0)
}

/** The changes as a reader of the newer version meets them. */
export function readingOrder(comparison: VersionComparison): Change[] {
  return comparison.changes
    .map((change) => ({ change, place: placeInNewer(change, comparison) }))
    .sort((a, b) => a.place - b.place)
    .map(({ change }) => change)
}

/** A short name for a change's texts, for a link to it: the number of a change can differ the next time two versions are compared. */
export function textKey(before: string | null, after: string | null): string {
  let hash = 5381
  for (const letter of JSON.stringify([before, after])) hash = ((hash * 33) ^ letter.codePointAt(0)!) >>> 0
  return hash.toString(36)
}
