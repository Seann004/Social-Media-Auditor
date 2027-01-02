import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Button from '../../../components/ui/Button'
import { changeLine, readingOrder, textKey } from '../changeLine'
import { versionTitle } from '../format'
import { marksOf, NO_MARKS, placeOf, spotIn } from '../marks'
import { matchingPlace } from '../scrollSync'
import type { Change, GuidelineVersion, PointedAt, Side, VersionComparison } from '../types'
import { useComparison } from '../useComparison'
import ChangeStepper from './ChangeStepper'
import CompareToolbar, { type View } from './CompareToolbar'
import { ErrorNote } from './Dialog'
import DocumentPane from './DocumentPane'
import LinedUpPane, { type LinedUpHandle } from './LinedUpPane'
import type { PdfPaneHandle } from './PdfPane'
import RewrittenNotice, { REWRITTEN_BELOW } from './RewrittenNotice'
import { tabClass } from './styles'

const NO_CHANGES: readonly Change[] = []

/** A change to open with, from a link: its texts' key, and the page in the newer version for when it is gone. */
export interface StartAt {
  key: string
  page: number | null
}

interface CompareViewProps {
  guidelineId: string
  /** Newest first. */
  versions: readonly GuidelineVersion[]
  from: string
  to: string
  startAt: StartAt | null
  onPick: (a: string, b: string) => void
}

const other = (side: Side): Side => (side === 'before' ? 'after' : 'before')

/** The same text's place in the other document. */
const across = ({ anchors, before, after }: VersionComparison, from: Side, place: number): number =>
  matchingPlace(anchors, { before: before.pageCount, after: after.pageCount }, from, place)

/** Two documents side by side: pointing at a change lights it up in both. Mounted again for every pair. */
export default function CompareView({ guidelineId, versions, from, to, startAt, onPick }: CompareViewProps) {
  const { comparison, error, retry } = useComparison(guidelineId, from, to)
  const [picked, setPicked] = useState<PointedAt | null>(null)
  const [hovered, setHovered] = useState<PointedAt | null>(null)
  const [selectedId, hoveredId] = [picked?.changeId ?? null, hovered?.changeId ?? null]
  const [zoom, setZoom] = useState(1)
  /** The side a phone shows, and the one last gone to. */
  const [side, setSide] = useState<Side>('after')
  // Null until the reader chooses: how much was rewritten decides what is shown first.
  const [chosenView, setView] = useState<View | null>(null)
  const [chosenSync, setSync] = useState<boolean | null>(null)
  const beforePane = useRef<PdfPaneHandle>(null)
  const afterPane = useRef<PdfPaneHandle>(null)
  const linedUp = useRef<LinedUpHandle>(null)

  const isRewritten = (comparison?.inPlace ?? 1) < REWRITTEN_BELOW
  // A server older than this page answers without rows: then only whole pages. While it compares, rows are expected.
  const canLineUp = comparison ? Boolean(comparison.rows && comparison.textBoxes) : !error
  const isLinedUp = canLineUp && (chosenView ?? (isRewritten ? 'pages' : 'rows')) === 'rows'
  const isSynced = chosenSync ?? !isRewritten

  const all = comparison?.changes ?? NO_CHANGES
  const steps = useMemo(() => (comparison ? readingOrder(comparison) : NO_CHANGES), [comparison])
  const marks = useMemo(() => (comparison ? { before: marksOf(all, 'before'), after: marksOf(all, 'after') } : { before: NO_MARKS, after: NO_MARKS }), [comparison, all])
  const pointedAt = hovered ?? picked
  const [activeId, activePart] = [pointedAt?.changeId ?? null, pointedAt?.part ?? null]
  const active = all.find((c) => c.id === activeId) ?? null
  const selected = all.find((c) => c.id === selectedId) ?? null

  const followBefore = useCallback((place: number) => {
    if (isSynced && comparison) afterPane.current?.show(across(comparison, 'before', place))
  }, [isSynced, comparison])
  const followAfter = useCallback((place: number) => {
    if (isSynced && comparison) beforePane.current?.show(across(comparison, 'after', place))
  }, [isSynced, comparison])

  /** Brings a change to the reading line, on both sides or on one. */
  const showChange = useCallback((change: Change, only?: Side) => {
    if (!comparison) return
    if (isLinedUp) {
      if (only) linedUp.current?.show(change.id, only)
      else linedUp.current?.show(change.id)
      return
    }
    const placeOn = (s: Side) => placeOf(change, s) ?? spotIn(marks[s], change.id)?.from ?? across(comparison, other(s), placeOf(change, other(s)) ?? 0)
    if (only !== 'after') beforePane.current?.show(placeOn('before'))
    if (only !== 'before') afterPane.current?.show(placeOn('after'))
  }, [comparison, isLinedUp, marks])

  const hover = useCallback((changeId: number | null, part?: number) => setHovered(changeId === null ? null : { changeId, part: part ?? null }), [])

  /** Without a part, as from the arrows, the whole change is picked. */
  const select = useCallback((changeId: number, part?: number) => {
    const change = all.find((c) => c.id === changeId)
    if (!change) return
    setPicked({ changeId, part: part ?? null })
    setHovered(null)
    // Lined up, each side shows where every change is, so the open one stays. Whole pages open the side that has the text.
    setSide((shown) => (isLinedUp || change[shown] ? shown : change.after ? 'after' : 'before'))
    showChange(change)
  }, [all, isLinedUp, showChange])

  const goTo = useCallback((changeId: number, where: Side) => {
    const change = all.find((c) => c.id === changeId)
    if (!change) return
    setPicked({ changeId, part: null })
    setHovered(null)
    setSide(where)
    showChange(change, where)
  }, [all, showChange])
  /** A phone's switch between the two. Moved text is somewhere else on the other side. */
  const switchTo = (where: Side) => {
    setSide(where)
    if (isLinedUp && selected?.type === 'moved') showChange(selected, where)
  }
  const goBefore = useCallback((changeId: number) => goTo(changeId, 'before'), [goTo])
  const goAfter = useCallback((changeId: number) => goTo(changeId, 'after'), [goTo])

  const started = useRef(false)
  useEffect(() => {
    if (!comparison || !startAt || started.current) return
    started.current = true
    const change = comparison.changes.find((c) => textKey(c.before?.text ?? null, c.after?.text ?? null) === startAt.key)
    if (change) return select(change.id)
    if (startAt.page === null) return
    const place = startAt.page - 1
    if (isLinedUp) return linedUp.current?.showPlace('after', place)
    afterPane.current?.show(place)
    beforePane.current?.show(across(comparison, 'after', place))
  }, [comparison, startAt, isLinedUp, select])

  // The picked change stays in view when switching between lined up and whole pages.
  const shownLinedUp = useRef(isLinedUp)
  useEffect(() => {
    if (shownLinedUp.current === isLinedUp) return
    shownLinedUp.current = isLinedUp
    if (selected) showChange(selected)
  }, [isLinedUp, selected, showChange])

  // A mark that scrolls away under the pointer is never "left", so what the pointer is on now decides.
  const lookUnder = ({ target }: { target: EventTarget }) => {
    if (hoveredId !== null && !(target instanceof Element && target.closest('[data-points]'))) setHovered(null)
  }

  const pane = { guidelineId, zoom, activeId, activePart, hoveredId, onSelect: select, onHover: hover }
  const versionOf = (id: string) => versions.find((v) => v.id === id)

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 md:px-6 pb-3 bg-white border-b border-slate-200 shrink-0">
        <CompareToolbar versions={versions} from={from} to={to} onPick={onPick} isSynced={isSynced} onSync={setSync} zoom={zoom} onZoom={setZoom}
          view={isLinedUp ? 'rows' : 'pages'} onView={canLineUp ? setView : undefined} />
      </div>
      {error && (
        <div className="flex flex-wrap items-center gap-3 px-4 md:px-6 py-2.5 bg-white border-b border-slate-200 shrink-0">
          <ErrorNote>{error}</ErrorNote><Button variant="secondary" size="sm" onClick={retry}>Try again</Button>
        </div>
      )}
      {!error && (
        <div className="flex items-center justify-between gap-x-4 min-h-12 px-4 md:px-6 py-1.5 bg-white border-b border-slate-200 shrink-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
            <p data-testid="change-line" aria-live="polite" className={`text-sm min-w-0 tabular-nums ${active ? 'font-medium text-slate-800' : 'text-slate-500'} ${comparison ? '' : 'animate-pulse'}`}>
              {lineFor(comparison, active)}
            </p>
            {selected && (
              // Beside each other the two sides show the same change at once, except lined up when it moved.
              <Button variant="secondary" size="xs" className={isLinedUp && selected.type === 'moved' ? '' : 'md:hidden'} onClick={() => goTo(selected.id, other(side))}>
                Show in the {side === 'before' ? 'newer' : 'older'} version
              </Button>
            )}
          </div>
          {all.length > 0 && <ChangeStepper changes={steps} selectedId={selectedId} onSelect={select} />}
        </div>
      )}
      {isRewritten && <RewrittenNotice />}
      <div className="md:hidden flex border-b border-slate-200 bg-white shrink-0" role="group" aria-label="What to show">
        {(['before', 'after'] as const).map((key) => (
          <button key={key} type="button" aria-pressed={side === key} onClick={() => switchTo(key)} className={tabClass(side === key)}>
            {sideName(key)}
          </button>
        ))}
      </div>
      <div className="flex-1 min-h-0 grid grid-cols-1 grid-rows-1 md:grid-cols-2" onMouseOver={lookUnder} onMouseLeave={() => setHovered(null)}>
        {isLinedUp ? (
          <section aria-label="Both versions" className="flex md:col-span-2 flex-col min-h-0 min-w-0">
            <div className="grid grid-cols-1 md:grid-cols-2 bg-white border-b border-slate-200 shrink-0">
              <SideTitle side="before" version={versionOf(from)} className={`${side === 'before' ? 'flex' : 'hidden'} md:flex md:border-r border-slate-200`} />
              <SideTitle side="after" version={versionOf(to)} className={`${side === 'after' ? 'flex' : 'hidden'} md:flex`} />
            </div>
            <LinedUpPane ref={linedUp} guidelineId={guidelineId} versionIds={{ before: from, after: to }} comparison={comparison} zoom={zoom}
              marks={marks} activeId={activeId} activePart={activePart} hoveredId={hoveredId} onSelect={select} onHover={hover} onGo={goTo} side={side} />
          </section>
        ) : (
          <>
            <SideSection side="before" isOpen={side === 'before'} version={versionOf(from)}>
              {(label) => <DocumentPane ref={beforePane} {...pane} versionId={from} label={label} marks={marks.before} onGo={goBefore} onPlace={followBefore} />}
            </SideSection>
            <SideSection side="after" isOpen={side === 'after'} version={versionOf(to)}>
              {(label) => <DocumentPane ref={afterPane} {...pane} versionId={to} label={label} marks={marks.after} onGo={goAfter} onPlace={followAfter} />}
            </SideSection>
          </>
        )}
      </div>
    </>
  )
}

function lineFor(comparison: VersionComparison | null, active: Change | null): string {
  if (!comparison) return 'Comparing the two documents…'
  if (active) return changeLine(active)
  if (comparison.changes.length === 0) return 'The wording is the same in both versions. Only the layout or the file changed.'
  return 'Point at a change, or tap it, to see it in both versions.'
}

interface SideSectionProps {
  side: Side
  /** On a phone: whether this is the one shown. */
  isOpen: boolean
  version: GuidelineVersion | undefined
  children: (label: string) => React.ReactNode
}

const sideName = (side: Side) => (side === 'before' ? 'Older' : 'Newer')
const sideLabel = (side: Side, version: GuidelineVersion | undefined) => (version ? versionTitle(version) : `${sideName(side)} version`)

function SideSection({ side, isOpen, version, children }: SideSectionProps) {
  return (
    <section className={`${isOpen ? 'flex' : 'hidden'} md:flex flex-col min-h-0 min-w-0 md:border-r border-slate-200`}>
      <SideTitle side={side} version={version} className="flex border-b border-slate-200" />
      {children(sideLabel(side, version))}
    </section>
  )
}

/** Which version a side shows, with its colour: red for the older, green for the newer. */
function SideTitle({ side, version, className }: { side: Side; version: GuidelineVersion | undefined; className: string }) {
  return (
    <h2 className={`items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-700 bg-white shrink-0 min-w-0 ${className}`}>
      <span className={`w-2 h-2 rounded-full shrink-0 ${side === 'before' ? 'bg-rose-400' : 'bg-emerald-400'}`} aria-hidden />
      <span className="truncate">{sideLabel(side, version)}</span>
      {version && <span className="font-normal text-slate-500 shrink-0">{sideName(side)}</span>}
    </h2>
  )
}
