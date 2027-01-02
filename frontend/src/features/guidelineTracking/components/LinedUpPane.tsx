import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, type RefObject } from 'react'
import { spotIn, type Mark, type PageMarks } from '../marks'
import { createPageImages } from '../pageImages'
import { GAP } from '../pageLayout'
import type { LoadedPdf } from '../pdfFile'
import { DIVIDER, layoutRows, rowOfChange, type Gap, type RowLayout } from '../rowLayout'
import type { Change, Side, VersionComparison } from '../types'
import { useLinedUpView } from '../useLinedUpView'
import { useOffScreen } from '../useOffScreen'
import { usePdf } from '../usePdf'
import { useSize } from '../useSize'
import { ErrorNote } from './Dialog'
import OffScreenNote from './OffScreenNote'
import { pointing } from './PageMarks'
import PageSlice from './PageSlice'

const NOTHING: readonly Mark[] = []
const BOTH: readonly Side[] = ['before', 'after']
/** Screens at least this wide show both versions side by side; a phone shows one at a time. */
const WIDE = '(min-width: 768px)'
/** A gap shorter than this, in pixels, has no room for its words. */
const LABEL_ROOM = 22

export interface LinedUpHandle {
  /** Brings a change to the reading line, where one side has it when that is given: text that moved is in two places. */
  show: (changeId: number, side?: Side) => void
  /** Brings a place of one side (page from 0, plus how far down it) to the reading line. */
  showPlace: (side: Side, place: number) => void
}

export interface LinedUpPaneProps {
  guidelineId: string
  versionIds: Record<Side, string>
  comparison: VersionComparison | null
  /** 1 fills the pane's width. */
  zoom: number
  marks: Record<Side, PageMarks>
  /** The change pointed at, or else the one picked. */
  activeId: number | null
  /** The one changed bit of it, or null for all of it. */
  activePart?: number | null
  /** The change pointed at. A note says where a side has it while that is off screen. */
  hoveredId?: number | null
  onSelect: (changeId: number, part?: number) => void
  onHover: (changeId: number | null, part?: number) => void
  /** A note was clicked: bring the change of that side here. */
  onGo: (changeId: number, side: Side) => void
  /** On a phone only this side is shown. */
  side: Side
}

type LinedUp = VersionComparison & Required<Pick<VersionComparison, 'rows' | 'textBoxes'>>
const isLinedUp = (comparison: VersionComparison | null): comparison is LinedUp => Boolean(comparison?.rows && comparison.textBoxes)

/** Both versions in rows, so that the same text starts level and the side without some text shows a gap where it would be. */
const LinedUpPane = forwardRef<LinedUpHandle, LinedUpPaneProps>(function LinedUpPane({ guidelineId, versionIds, comparison, ...view }, ref) {
  const before = usePdf(guidelineId, versionIds.before)
  const after = usePdf(guidelineId, versionIds.after)
  const rows = useRef<LinedUpHandle>(null)
  /** Asked for before the documents were open. */
  const waiting = useRef<((view: LinedUpHandle) => void) | null>(null)

  useImperativeHandle(ref, () => {
    const once = (work: (view: LinedUpHandle) => void) => {
      if (rows.current) work(rows.current)
      else waiting.current = work
    }
    return {
      show: (changeId, side) => once((view) => view.show(changeId, side)),
      showPlace: (side, place) => once((view) => view.showPlace(side, place)),
    }
  }, [])
  const isReady = Boolean(before.pdf && after.pdf && isLinedUp(comparison))
  useEffect(() => {
    if (!isReady || !waiting.current || !rows.current) return
    waiting.current(rows.current)
    waiting.current = null
  }, [isReady])

  const errors = [...new Set([before.error, after.error].filter((e): e is string => Boolean(e)))]
  if (errors.length > 0) {
    return <div className="flex-1 min-h-0 p-4 space-y-2 bg-slate-100">{errors.map((e) => <ErrorNote key={e}>{e}</ErrorNote>)}</div>
  }
  if (!before.pdf || !after.pdf || !isLinedUp(comparison)) {
    return <p className="flex-1 min-h-0 flex items-center justify-center bg-slate-100 text-sm text-slate-500 animate-pulse">Opening the documents…</p>
  }
  return <Rows ref={rows} pdfs={{ before: before.pdf, after: after.pdf }} comparison={comparison} {...view} />
})

export default LinedUpPane

function useIsWide(): boolean {
  const [isWide, setIsWide] = useState(() => typeof window.matchMedia !== 'function' || window.matchMedia(WIDE).matches)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const query = window.matchMedia(WIDE)
    const changed = () => setIsWide(query.matches)
    changed()
    query.addEventListener('change', changed)
    return () => query.removeEventListener('change', changed)
  }, [])
  return isWide
}

interface RowsProps extends Omit<LinedUpPaneProps, 'guidelineId' | 'versionIds' | 'comparison'> {
  pdfs: Record<Side, LoadedPdf>
  comparison: LinedUp
}

/** The open documents in rows. Only the rows near the screen are drawn. */
const Rows = forwardRef<LinedUpHandle, RowsProps>(function Rows({ pdfs, comparison, zoom, marks, activeId, activePart = null, hoveredId = null, onSelect, onHover, onGo, side }, ref) {
  const box = useRef<HTMLDivElement>(null)
  const size = useSize(box)
  const isWide = useIsWide()
  const sides = isWide ? BOTH : [side]
  const pageWidth = Math.max(0, Math.floor(((size.width - (sides.length + 1) * GAP) / sides.length) * zoom))
  const images = useMemo(() => ({ before: createPageImages(pdfs.before.document), after: createPageImages(pdfs.after.document) }), [pdfs.before, pdfs.after])
  const types = useMemo(() => new Map(comparison.changes.map((c) => [c.id, c.type])), [comparison.changes])
  const layout = useMemo(
    () => layoutRows(comparison.rows, comparison.textBoxes, { before: pdfs.before.sizes, after: pdfs.after.sizes }, pageWidth, types),
    [comparison.rows, comparison.textBoxes, pdfs.before.sizes, pdfs.after.sizes, pageWidth, types],
  )
  const { view, show, showPlace, scrolled } = useLinedUpView(box, layout, pageWidth, comparison.changes, size.height)
  // One side alone, as on a phone, shows where that side has the change: moved text is in two places.
  const shownSide = isWide ? undefined : side
  useImperativeHandle(ref, () => ({ show: (changeId, at = shownSide) => show(changeId, at), showPlace }), [show, showPlace, shownSide])
  const hovered = useMemo(() => comparison.changes.find((c) => c.id === hoveredId) ?? null, [comparison.changes, hoveredId])

  const width = sides.length * pageWidth + (sides.length + 1) * GAP
  // A long row, such as a passage of many pages, draws only its pages near the screen. Hidden, as on a phone showing the
  // list of changes, the view has no width and draws nothing.
  const isNear = (y: number, height: number) => y < view.to && y + height > view.from
  const shown = pageWidth > 0 ? layout.rows.slice(view.first, view.last + 1) : []
  return (
    <div className="relative flex-1 min-h-0">
      <div ref={box} onScroll={scrolled} tabIndex={0} role="region" aria-label="Both versions, lined up"
        className="absolute inset-0 overflow-auto overscroll-contain bg-slate-100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600">
        <div className="relative mx-auto" style={{ height: layout.height + 2 * GAP, width }}>
          {shown.map((row, i) => (
            <div key={view.first + i} data-row={view.first + i} className="absolute inset-x-0" style={{ top: GAP + row.top, height: row.height }}>
              {sides.map((s, column) => (
                <div key={s} data-side={s} className="absolute top-0 bottom-0" style={{ left: GAP + column * (pageWidth + GAP), width: pageWidth }}>
                  {row[s].dividers.map((d) => <PageDivider key={`page ${d.page}`} page={d.page} top={d.top} />)}
                  {row[s].strips.filter((strip) => isNear(row.top + strip.top, strip.height)).map((strip) => (
                    <div key={`${strip.page} ${strip.from}`} className="absolute inset-x-0" style={{ top: strip.top }}>
                      <PageSlice images={images[s]} index={strip.page} from={strip.from} to={strip.to} width={pageWidth}
                        pageHeight={layout.pageHeights[s][strip.page]} marks={marks[s].get(strip.page + 1) ?? NOTHING} activeId={activeId} activePart={activePart} onSelect={onSelect} onHover={onHover} />
                    </div>
                  ))}
                  {row[s].gap && <GapFill gap={row[s].gap} changeId={row.changeId} isActive={row.changeId === activeId} onSelect={onSelect} onHover={onHover} />}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="pointer-events-none absolute inset-0 flex">
        {sides.map((s) => (
          <div key={s} className="relative flex-1">
            <SideNote box={box} side={s} change={hovered} marks={marks[s]} layout={layout} isReady={pageWidth > 0} onHover={onHover} onGo={onGo} />
          </div>
        ))}
      </div>
      <div className="pointer-events-none absolute bottom-3 inset-x-0 flex justify-around">
        {sides.map((s) => (
          <p key={s} data-pages={s} className="px-2.5 py-1 rounded-full bg-slate-900/75 text-white text-2xs font-semibold tabular-nums">
            Page {view.pages[s] + 1} of {pdfs[s].sizes.length}
          </p>
        ))}
      </div>
    </div>
  )
})

interface SideNoteProps extends Pick<RowsProps, 'onHover' | 'onGo'> {
  box: RefObject<HTMLDivElement>
  side: Side
  /** The change pointed at. */
  change: Change | null
  marks: PageMarks
  layout: RowLayout
  isReady: boolean
}

/** Where one side has the change pointed at, while that is off screen. */
function SideNote({ box, side, change, marks, layout, isReady, onHover, onGo }: SideNoteProps) {
  const stretch = useMemo(() => {
    const spot = change && isReady ? spotIn(marks, change.id) : null
    const start = spot && change ? rowOfChange(layout, change, side) : null
    if (!spot || !start || !change) return null
    const top = GAP + start.y
    return { changeId: change.id, page: spot.page, top, bottom: top + (spot.to - spot.from) * layout.pageHeights[side][spot.page - 1] }
  }, [change, isReady, marks, layout, side])
  const note = useOffScreen(box, stretch)
  return note && <OffScreenNote note={note} onHover={onHover} onGo={(changeId) => onGo(changeId, side)} />
}

/** The line where a new page begins, with its number. */
function PageDivider({ page, top }: { page: number; top: number }) {
  return (
    <div className="absolute inset-x-0 flex items-center gap-2 px-1 text-2xs font-medium text-slate-500" style={{ top, height: DIVIDER }}>
      <span className="h-px flex-1 bg-slate-300" aria-hidden />
      Page {page + 1}
      <span className="h-px flex-1 bg-slate-300" aria-hidden />
    </div>
  )
}

const MEANING = { added: 'Added in the newer version', removed: 'Not in the newer version' } as const
const STRIPES = {
  added: 'border-emerald-300 text-emerald-800 bg-[repeating-linear-gradient(135deg,theme(colors.emerald.100)_0_6px,theme(colors.emerald.50)_6px_12px)]',
  removed: 'border-rose-300 text-rose-800 bg-[repeating-linear-gradient(135deg,theme(colors.rose.100)_0_6px,theme(colors.rose.50)_6px_12px)]',
} as const

/**
 * What fills the shorter side of a row. Opposite text only the other version has: stripes that say so, and pick the change when clicked.
 * Elsewhere the page just goes on.
 */
function GapFill({ gap, changeId, isActive, ...mouse }: Pick<RowsProps, 'onSelect' | 'onHover'> & { gap: Gap; changeId: number | null; isActive: boolean }) {
  const box = { top: gap.top, height: gap.height }
  if (gap.kind === 'plain' || changeId === null) return <div aria-hidden data-gap="plain" className="absolute inset-x-0 bg-white" style={box} />
  return (
    <div aria-hidden data-gap={gap.kind} data-active={isActive || undefined} title={MEANING[gap.kind]} {...pointing(changeId, mouse)}
      className={`absolute inset-x-0 flex items-center justify-center overflow-hidden cursor-pointer border-y ${STRIPES[gap.kind]} ${isActive ? 'ring-2 ring-inset ring-blue-500' : ''}`} style={box}>
      {gap.height >= LABEL_ROOM && <span className="px-2 py-0.5 rounded-full bg-white/90 text-2xs font-semibold whitespace-nowrap">{MEANING[gap.kind]}</span>}
    </div>
  )
}
