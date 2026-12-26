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

/** The boxes coloured on the page: the changed words, or all of a text that moved, since none of its words changed. */
export const wordBoxes = ({ type, rects }: Pick<Mark, 'type' | 'rects'>): readonly HighlightRect[] =>
  type === 'moved' ? rects : rects.filter((r) => r.strong)

/** The rest of the sentence around the changed words: outlined only while the change is picked. */
export const sentenceBoxes = ({ type, rects }: Pick<Mark, 'type' | 'rects'>): readonly HighlightRect[] =>
  type === 'moved' ? [] : rects.filter((r) => !r.strong)

/** Red for words that went, green for words that came, violet for text that moved. Unchanged words get no colour. */
export function markColour({ type, side }: Pick<Mark, 'type' | 'side'>): string {
  if (type === 'moved') return 'bg-violet-300/60'
  return side === 'before' ? 'bg-rose-300/70' : 'bg-emerald-300/70'
}

/** The same colours, strong enough to see as a thin bar in the margin. */
export function barColour({ type, side }: Pick<Mark, 'type' | 'side'>): string {
  if (type === 'moved') return 'bg-violet-500'
  return side === 'before' ? 'bg-rose-500' : 'bg-emerald-500'
}

/** A bar in the page's margin beside a line with a change, in fractions of the page's height. */
export interface MarginBar {
  changeId: number
  type: ChangeType
  side: Side
  y: number
  h: number
}

/** Boxes this close in height are on the same line. */
const SAME_LINE = 0.4

/** One bar per line that has changed words: two changed bits of the same line make one bar. */
export function marginBars(marks: readonly Mark[]): MarginBar[] {
  return marks.flatMap(({ changeId, type, side, rects }) =>
    wordBoxes({ type, rects }).reduce<MarginBar[]>((bars, r) => {
      const last = bars[bars.length - 1]
      if (last && Math.abs(last.y - r.y) < SAME_LINE * r.h) {
        const bottom = Math.max(last.y + last.h, r.y + r.h)
        const top = Math.min(last.y, r.y)
        return [...bars.slice(0, -1), { ...last, y: top, h: bottom - top }]
      }
      return [...bars, { changeId, type, side, y: r.y, h: r.h }]
    }, []),
  )
}
