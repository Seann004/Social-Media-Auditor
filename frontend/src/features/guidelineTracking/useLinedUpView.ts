import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { GAP, READING_LINE } from './pageLayout'
import { drawingWindow, pageAt, rowAt, rowOfChange, rowsInView, yOfPlace, type RowLayout } from './rowLayout'
import type { Change, Side } from './types'

/** What stays at the reading line when the rows are laid out again: a change or a place asked for, or a point in a row. */
type Target = { changeId: number; side?: Side } | { side: Side; place: number } | { row: number; offset: number }

/** What the lined-up view draws, and where the reader is. */
export interface LinedUpView {
  /** The rows near the screen, from first to last. */
  first: number
  last: number
  /** The heights between which strips of pages are drawn. */
  from: number
  to: number
  /** The page at the reading line on each side, from 0. */
  pages: Record<Side, number>
}

/** The point in a row at a height, as how far down the row it is. */
function targetAt(layout: RowLayout, y: number): Target {
  const index = rowAt(layout, y)
  if (index < 0) return { row: 0, offset: 0 }
  const row = layout.rows[index]
  return { row: index, offset: row.height > 0 ? Math.min(1, Math.max(0, (y - row.top) / row.height)) : 0 }
}

/**
 * Follows the scrolling of the lined-up view `box`: which rows and strips to draw, and which page each side is on. Keeps
 * the change asked for, or the point the reader scrolled to, at the reading line when the rows are laid out again.
 */
export function useLinedUpView(box: RefObject<HTMLDivElement>, layout: RowLayout, pageWidth: number, changes: readonly Change[], viewHeight: number) {
  const [view, setView] = useState<LinedUpView>({ first: 0, last: -1, from: 0, to: 0, pages: { before: 0, after: 0 } })
  const target = useRef<Target>({ row: 0, offset: 0 })
  /** Where this view last scrolled itself, so that its own scrolling is not taken for the reader's. */
  const ownScroll = useRef<number | null>(null)

  const look = useCallback(() => {
    const element = box.current
    if (!element || pageWidth === 0) return
    const top = element.scrollTop - GAP
    const { first, last } = rowsInView(layout, top, element.clientHeight, element.clientHeight)
    const { from, to } = drawingWindow(top, element.clientHeight)
    const y = top + element.clientHeight * READING_LINE
    const pages = { before: pageAt(layout, 'before', y), after: pageAt(layout, 'after', y) }
    setView((v) =>
      v.first === first && v.last === last && v.from === from && v.to === to && v.pages.before === pages.before && v.pages.after === pages.after
        ? v
        : { first, last, from, to, pages },
    )
  }, [box, layout, pageWidth])

  /** Scrolls the target to the reading line, once the rows are laid out. */
  const apply = useCallback(() => {
    const element = box.current
    if (!element || pageWidth === 0 || layout.rows.length === 0) return
    let y: number
    const wanted = target.current
    if (!('row' in wanted)) {
      const change = 'changeId' in wanted ? changes.find((c) => c.id === wanted.changeId) : undefined
      const found = 'place' in wanted ? yOfPlace(layout, wanted.side, wanted.place) : change ? rowOfChange(layout, change, wanted.side) : null
      if (!found) return
      y = found.y
      target.current = targetAt(layout, y)
    } else {
      const row = layout.rows[Math.min(wanted.row, layout.rows.length - 1)]
      y = row.top + wanted.offset * row.height
    }
    element.scrollTop = Math.max(0, Math.round(GAP + y - element.clientHeight * READING_LINE))
    ownScroll.current = element.scrollTop
    look()
  }, [box, changes, layout, pageWidth, look])

  /** Brings a change to the reading line, where one side has it when that is given. */
  const show = useCallback((changeId: number, side?: Side) => {
    target.current = { changeId, side }
    apply()
  }, [apply])
  const showPlace = useCallback((side: Side, place: number) => {
    target.current = { side, place }
    apply()
  }, [apply])

  // After zooming, resizing or switching sides the reader is still at the same text.
  useLayoutEffect(() => apply(), [apply])
  useEffect(look, [look, viewHeight])

  /** For the view's scroll events: what the reader scrolled to stays at the reading line from now on. */
  const scrolled = useCallback(() => {
    const element = box.current
    if (!element || pageWidth === 0) return
    look()
    if (ownScroll.current !== null && Math.abs(element.scrollTop - ownScroll.current) <= 1) return
    ownScroll.current = null
    target.current = targetAt(layout, element.scrollTop - GAP + element.clientHeight * READING_LINE)
  }, [box, layout, pageWidth, look])

  return { view, show, showPlace, scrolled }
}
