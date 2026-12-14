import type { Change, ChangeType, HighlightRect, Side } from './types'

/** A change's boxes on one page of one document. */
export interface Mark {
  changeId: number
  type: ChangeType
  side: Side
  rects: readonly HighlightRect[]
}

/** Page (from 1) to the marks on it. */
export type PageMarks = ReadonlyMap<number, readonly Mark[]>

export const NO_MARKS: PageMarks = new Map()

export function marksOf(changes: readonly Change[], side: Side): PageMarks {
  const pages = new Map<number, Mark[]>()
  for (const change of changes) {
    const rects = change[side]?.rects ?? []
    for (const page of new Set(rects.map((r) => r.page))) {
      const mark = { changeId: change.id, type: change.type, side, rects: rects.filter((r) => r.page === page) }
      pages.set(page, [...(pages.get(page) ?? []), mark])
    }
  }
  return pages
}

/** Where a change starts in a document, as a place (see pageLayout.ts), or null when that document does not have it. */
export function placeOf(change: Change, side: Side): number | null {
  const text = change[side]
  if (!text) return null
  const first = text.rects.find((r) => r.strong) ?? text.rects[0]
  return first ? first.page - 1 + first.y : text.page - 1
}

/** Red for words that went, green for words that came, violet for text that moved; pale for the sentence around them. */
export function markColour({ type, side }: Pick<Mark, 'type' | 'side'>, strong: boolean): string {
  if (type === 'moved') return 'bg-violet-300/60'
  if (!strong) return 'bg-amber-200/50'
  return side === 'before' ? 'bg-rose-300/70' : 'bg-emerald-300/70'
}
