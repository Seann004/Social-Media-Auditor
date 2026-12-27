import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Button from '../../../components/ui/Button'
import { useStore } from '../../../store/useStore'
import { firstKind, kindOf, splitByKind, type Kind } from '../changeKinds'
import { versionTitle } from '../format'
import { marksOf, NO_MARKS, placeOf } from '../marks'
import { matchingPlace } from '../scrollSync'
import type { Change, GuidelineVersion, Side, VersionComparison } from '../types'
import { useComparison } from '../useComparison'
import ChangePanel, { ChangeStepper } from './ChangePanel'
import CompareToolbar, { type View } from './CompareToolbar'
import { ErrorNote } from './Dialog'
import DocumentPane from './DocumentPane'
import FindUpdates from './FindUpdates'
import LinedUpPane, { type LinedUpHandle } from './LinedUpPane'
import type { PdfPaneHandle } from './PdfPane'
import { tabClass } from './styles'

/** On a phone one of the three is shown at a time. */
type Tab = Side | 'changes'

const NO_CHANGES: readonly Change[] = []

interface CompareViewProps {
  guidelineId: string
  /** Newest first. */
  versions: readonly GuidelineVersion[]
  from: string
  to: string
  onPick: (a: string, b: string) => void
}

/** The same text's place in the other document. */
const across = ({ anchors, before, after }: VersionComparison, from: Side, place: number): number =>
  matchingPlace(anchors, { before: before.pageCount, after: after.pageCount }, from, place)

/** Two documents side by side and the list of changes, each following the others. Mounted again for every pair. */
export default function CompareView({ guidelineId, versions, from, to, onPick }: CompareViewProps) {
  const isAdmin = useStore((s) => s.users.find((u) => u.id === s.currentUserId)?.role === 'admin')
  const { comparison, error, retry, explaining, explain } = useComparison(guidelineId, from, to)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [isSynced, setIsSynced] = useState(true)
  const [zoom, setZoom] = useState(1)
  const [tab, setTab] = useState<Tab>('after')
  // Which list is open: none picked yet means the rule changes, unless every change is wording only.
  const [kind, setKind] = useState<Kind | null>(null)
  const [view, setView] = useState<View>('rows')
  const beforePane = useRef<PdfPaneHandle>(null)
  const afterPane = useRef<PdfPaneHandle>(null)
  const linedUp = useRef<LinedUpHandle>(null)
  // A server older than this page answers without rows: then only whole pages. While it compares, rows are expected.
  const canLineUp = comparison ? Boolean(comparison.rows && comparison.textBoxes) : !error
  const isLinedUp = canLineUp && view === 'rows'

  const all = comparison?.changes ?? NO_CHANGES
  const split = useMemo(() => splitByKind(all), [all])
  const shownKind = kind ?? firstKind(split)
  const marks = useMemo(() => ({ before: marksOf(all, 'before'), after: marksOf(all, 'after') }), [all])

  const followBefore = useCallback((place: number) => {
    if (isSynced && comparison) afterPane.current?.show(across(comparison, 'before', place))
  }, [isSynced, comparison])
  const followAfter = useCallback((place: number) => {
    if (isSynced && comparison) beforePane.current?.show(across(comparison, 'after', place))
  }, [isSynced, comparison])

  const showChange = useCallback((change: Change) => {
    if (!comparison) return
    if (isLinedUp) {
      linedUp.current?.show(change.id)
      return
    }
    const [old, now] = [placeOf(change, 'before'), placeOf(change, 'after')]
    beforePane.current?.show(old ?? across(comparison, 'after', now ?? 0))
    afterPane.current?.show(now ?? across(comparison, 'before', old ?? 0))
  }, [comparison, isLinedUp])

  const select = useCallback((changeId: number) => {
    const change = comparison?.changes.find((c) => c.id === changeId)
    if (!change) return
    setSelectedId(changeId)
    setKind(kindOf(change))
    // Lined up, each side shows where every change is, so the open one stays. Whole pages open the side that has the text.
    setTab((shown) => (shown !== 'changes' && (isLinedUp || change[shown]) ? shown : change.after ? 'after' : 'before'))
    showChange(change)
  }, [comparison, isLinedUp, showChange])

  // The picked change stays in view when switching between lined up and whole pages.
  const shownLinedUp = useRef(isLinedUp)
  useEffect(() => {
    if (shownLinedUp.current === isLinedUp) return
    shownLinedUp.current = isLinedUp
    const change = comparison?.changes.find((c) => c.id === selectedId)
    if (change) showChange(change)
  }, [isLinedUp, comparison, selectedId, showChange])

  const tabs: [Tab, string][] = [['before', 'Older'], ['after', 'Newer'], ['changes', comparison ? `Changes (${all.length})` : 'Changes']]
  const pane = { guidelineId, zoom, selectedId, onSelect: select }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 md:px-6 pb-3 bg-white border-b border-slate-200 shrink-0">
        <CompareToolbar versions={versions} from={from} to={to} onPick={onPick} isSynced={isSynced} onSync={setIsSynced} zoom={zoom} onZoom={setZoom}
          view={isLinedUp ? 'rows' : 'pages'} onView={canLineUp ? setView : undefined} />
        {all.length > 0 && <ChangeStepper changes={split[shownKind].steps} selectedId={selectedId} onSelect={select} />}
      </div>
      <div className="md:hidden flex border-b border-slate-200 bg-white shrink-0" role="group" aria-label="What to show">
        {tabs.map(([key, label]) => (
          <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)} className={tabClass(tab === key)}>
            {label}
          </button>
        ))}
      </div>
      <div className="flex-1 min-h-0 grid grid-cols-1 grid-rows-1 md:grid-cols-2 md:grid-rows-[minmax(0,3fr)_minmax(16rem,2fr)] xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_22rem] xl:grid-rows-1">
        {isLinedUp ? (
          <section aria-label="Both versions" className={`${tab === 'changes' ? 'hidden' : 'flex'} md:flex md:col-span-2 flex-col min-h-0 min-w-0 md:border-r border-slate-200`}>
            <div className="grid grid-cols-1 md:grid-cols-2 bg-white border-b border-slate-200 shrink-0">
              <SideTitle side="before" version={versions.find((v) => v.id === from)} className={`${tab === 'before' ? 'flex' : 'hidden'} md:flex md:border-r border-slate-200`} />
              <SideTitle side="after" version={versions.find((v) => v.id === to)} className={`${tab === 'before' ? 'hidden' : 'flex'} md:flex`} />
            </div>
            <LinedUpPane ref={linedUp} guidelineId={guidelineId} versionIds={{ before: from, after: to }} comparison={comparison} zoom={zoom}
              marks={marks} selectedId={selectedId} onSelect={select} side={tab === 'before' ? 'before' : 'after'} />
          </section>
        ) : (
          <>
            <SideSection side="before" isOpen={tab === 'before'} version={versions.find((v) => v.id === from)}>
              {(label) => <DocumentPane ref={beforePane} {...pane} versionId={from} label={label} marks={comparison ? marks.before : NO_MARKS} onPlace={followBefore} />}
            </SideSection>
            <SideSection side="after" isOpen={tab === 'after'} version={versions.find((v) => v.id === to)}>
              {(label) => <DocumentPane ref={afterPane} {...pane} versionId={to} label={label} marks={comparison ? marks.after : NO_MARKS} onPlace={followAfter} />}
            </SideSection>
          </>
        )}
        <aside aria-label="What changed" className={`${tab === 'changes' ? 'flex' : 'hidden'} md:flex md:col-span-2 xl:col-span-1 flex-col min-h-0 bg-white md:border-t xl:border-t-0 border-slate-200`}>
          {error && <div className="space-y-3 p-4"><ErrorNote>{error}</ErrorNote><Button variant="secondary" size="sm" onClick={retry}>Try again</Button></div>}
          {!comparison && !error && <p className="text-sm text-slate-500 text-center px-6 py-10 animate-pulse">Comparing the two documents…</p>}
          {comparison && (
            <ChangePanel comparison={comparison} explaining={explaining} onExplain={explain} split={split} kind={shownKind} onKind={setKind} selectedId={selectedId} onSelect={select} />
          )}
          {isAdmin && all.length > 0 && <FindUpdates guidelineId={guidelineId} from={from} to={to} onPrepare={comparison?.canAsk && comparison.unjudged > 0 ? explain : undefined} />}
        </aside>
      </div>
    </>
  )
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
