import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { spotIn, type Mark, type PageMarks } from '../marks'
import { GAP, layoutPages, pagesInView, placeAt, READING_LINE, yOf } from '../pageLayout'
import type { LoadedPdf } from '../pdfFile'
import { useOffScreen } from '../useOffScreen'
import { useSize } from '../useSize'
import OffScreenNote from './OffScreenNote'
import PdfPage from './PdfPage'

const NOTHING: readonly Mark[] = []

export interface PdfPaneHandle {
  /** Brings a place (page from 0, plus how far down it) to the reading line. Not reported through onPlace. */
  show: (place: number) => void
}

export interface PdfPaneProps {
  label: string
  pdf: LoadedPdf
  /** 1 fills the pane's width. */
  zoom: number
  marks: PageMarks
  /** The change pointed at, or else the one picked. */
  activeId?: number | null
  /** The one changed bit of it, or null for all of it. */
  activePart?: number | null
  /** The change pointed at, here or in the other document. A note says where it is while it is off screen. */
  hoveredId?: number | null
  onSelect?: (changeId: number, part?: number) => void
  onHover?: (changeId: number | null, part?: number) => void
  /** The note was clicked: bring the change here. */
  onGo?: (changeId: number) => void
  /** The reader scrolled to this place. */
  onPlace?: (place: number) => void
}

/** A scrolling document with its changes marked. Only the pages near the screen are drawn. */
const PdfPane = forwardRef<PdfPaneHandle, PdfPaneProps>(function PdfPane({ label, pdf, zoom, marks, activeId = null, activePart = null, hoveredId = null, onSelect, onHover, onGo, onPlace }, ref) {
  const box = useRef<HTMLDivElement>(null)
  const size = useSize(box)
  const pageWidth = Math.max(0, Math.floor((size.width - 2 * GAP) * zoom))
  const layout = useMemo(() => layoutPages(pdf.sizes, pageWidth, GAP), [pdf.sizes, pageWidth])
  const [view, setView] = useState({ first: 0, last: -1, page: 1 })
  const place = useRef(0)
  /** Where this pane last scrolled itself, so that its own scrolling is not taken for the reader's. */
  const ownScroll = useRef<number | null>(null)

  const look = useCallback(() => {
    const element = box.current
    if (!element || pageWidth === 0) return
    const { first, last } = pagesInView(layout, element.scrollTop, element.clientHeight)
    const page = Math.floor(placeAt(layout, element.scrollTop + element.clientHeight * READING_LINE)) + 1
    setView((v) => (v.first === first && v.last === last && v.page === page ? v : { first, last, page }))
  }, [layout, pageWidth])

  const show = useCallback((target: number) => {
    place.current = target
    const element = box.current
    if (!element || pageWidth === 0) return
    element.scrollTop = yOf(layout, target) - element.clientHeight * READING_LINE
    ownScroll.current = element.scrollTop
    look()
  }, [layout, pageWidth, look])

  useImperativeHandle(ref, () => ({ show }), [show])
  // After zooming, resizing or coming on screen the reader is still at the same text.
  useLayoutEffect(() => show(place.current), [show])
  useEffect(look, [look, size.height])

  const spot = useMemo(() => (hoveredId === null ? null : spotIn(marks, hoveredId)), [marks, hoveredId])
  const note = useOffScreen(box, spot && pageWidth > 0 ? { changeId: hoveredId!, page: spot.page, top: yOf(layout, spot.from), bottom: yOf(layout, spot.to) } : null)

  function scrolled() {
    const element = box.current
    if (!element || pageWidth === 0) return
    look()
    if (ownScroll.current !== null && Math.abs(element.scrollTop - ownScroll.current) <= 1) return
    ownScroll.current = null
    place.current = placeAt(layout, element.scrollTop + element.clientHeight * READING_LINE)
    onPlace?.(place.current)
  }

  return (
    <div className="relative flex-1 min-h-0">
      <div ref={box} onScroll={scrolled} tabIndex={0} role="region" aria-label={label}
        className="absolute inset-0 overflow-auto overscroll-contain bg-slate-100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600">
        <div className="relative mx-auto" style={{ height: layout.height, width: pageWidth + 2 * GAP }}>
          {layout.pages.slice(view.first, view.last + 1).map((page, i) => (
            <div key={view.first + i} className="absolute" style={{ top: page.top, left: GAP }}>
              <PdfPage document={pdf.document} index={view.first + i} width={page.width} height={page.height}
                marks={marks.get(view.first + i + 1) ?? NOTHING} activeId={activeId} activePart={activePart} onSelect={onSelect} onHover={onHover} />
            </div>
          ))}
        </div>
      </div>
      {note && onHover && onGo && <OffScreenNote note={note} onHover={onHover} onGo={onGo} />}
      <p className="absolute bottom-3 left-1/2 -translate-x-1/2 px-2.5 py-1 rounded-full bg-slate-900/75 text-white text-2xs font-semibold tabular-nums pointer-events-none">
        Page {view.page} of {pdf.sizes.length}
      </p>
    </div>
  )
})

export default PdfPane
