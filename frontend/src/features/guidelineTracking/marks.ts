import type { Caret, Change, ChangeType, HighlightRect, Side } from './types'

/** A change's boxes on one page of one document. */
export interface Mark {
  changeId: number
  type: ChangeType
  side: Side
  rects: readonly HighlightRect[]
  /** Spots on the page where words only the other document has belong. */
  carets: readonly Caret[]
}

/** Page (from 1) to the marks on it. */
export type PageMarks = ReadonlyMap<number, readonly Mark[]>

export const NO_MARKS: PageMarks = new Map()

export function marksOf(changes: readonly Change[], side: Side): PageMarks {
  const pages = new Map<number, Mark[]>()
  for (const change of changes) {
    const rects = change[side]?.rects ?? []
    const carets = (change.carets ?? []).filter((c) => c.side === side)
    for (const page of new Set([...rects.map((r) => r.page), ...carets.map((c) => c.page)])) {
      const mark = {
        changeId: change.id,
        type: change.type,
        side,
        rects: rects.filter((r) => r.page === page),
        carets: carets.filter((c) => c.page === page),
      }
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

/** Where a change is on a side, by its text or its gap mark: the page it starts on (from 1), and its first and last place. */
export function spotIn(marks: PageMarks, changeId: number): { page: number; from: number; to: number } | null {
  const boxes = [...marks.values()].flat().filter((m) => m.changeId === changeId).flatMap((m) => [...m.rects, ...m.carets])
  if (boxes.length === 0) return null
  const [from, to] = [Math.min(...boxes.map((b) => b.page - 1 + b.y)), Math.max(...boxes.map((b) => b.page - 1 + b.y + b.h))]
  return { page: Math.floor(from) + 1, from, to }
}

/** The boxes coloured on the page: the changed words, or all of a text that moved. */
export const wordBoxes = ({ type, rects }: Pick<Mark, 'type' | 'rects'>): readonly HighlightRect[] =>
  type === 'moved' ? rects : rects.filter((r) => r.strong)

/** The rest of the sentence around the changed words: outlined only while the change is active. */
export const sentenceBoxes = ({ type, rects }: Pick<Mark, 'type' | 'rects'>): readonly HighlightRect[] =>
  type === 'moved' ? [] : rects.filter((r) => !r.strong)

/** Red for words that went, green for words that came, violet for unchanged words of a text that moved. Other unchanged words get no colour. */
export function markColour({ type, side }: Pick<Mark, 'type' | 'side'>, isChanged: boolean): string {
  if (type === 'moved' && !isChanged) return 'bg-violet-300/60'
  return side === 'before' ? 'bg-rose-300/70' : 'bg-emerald-300/70'
}

/** A gap mark is coloured for the words the other document has there: green where the newer one added words, red where it removed them. */
export const caretColour = (side: Side): string => (side === 'before' ? 'bg-emerald-600' : 'bg-rose-600')

/** The same colours, strong enough to see as a thin bar in the margin. */
export function barColour({ type, side, isCaret }: Pick<MarginBar, 'type' | 'side' | 'isCaret'>): string {
  if (isCaret) return side === 'before' ? 'bg-emerald-500' : 'bg-rose-500'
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
  /** Set for the line of a gap mark that has no changed words of its own. */
  isCaret?: boolean
}

/** Boxes this close in height are on the same line. */
const SAME_LINE = 0.4

const onSameLine = (bar: Pick<MarginBar, 'y'>, box: Pick<Caret, 'y' | 'h'>) => Math.abs(bar.y - box.y) < SAME_LINE * box.h

/** One bar per line that has changed words: two changed bits of the same line make one bar. */
function wordBars({ changeId, type, side, rects }: Mark): MarginBar[] {
  return wordBoxes({ type, rects }).reduce<MarginBar[]>((bars, r) => {
    const last = bars[bars.length - 1]
    if (last && onSameLine(last, r)) {
      const bottom = Math.max(last.y + last.h, r.y + r.h)
      const top = Math.min(last.y, r.y)
      return [...bars.slice(0, -1), { ...last, y: top, h: bottom - top }]
    }
    return [...bars, { changeId, type, side, y: r.y, h: r.h }]
  }, [])
}

/** One bar per line with changed words or gap marks: a gap mark on a line that already has a bar for the change adds none. */
export function marginBars(marks: readonly Mark[]): MarginBar[] {
  return marks.flatMap((mark) =>
    mark.carets.reduce<MarginBar[]>(
      (bars, c) =>
        bars.some((bar) => onSameLine(bar, c))
          ? bars
          : [...bars, { changeId: mark.changeId, type: mark.type, side: mark.side, y: c.y, h: c.h, isCaret: true }],
      wordBars(mark),
    ),
  )
}
