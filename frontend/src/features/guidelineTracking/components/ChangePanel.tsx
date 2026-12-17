import { CaretDownIcon, CaretUpIcon, SparkleIcon } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import { CHANGE_ORDER, CHANGE_STYLE, DIRECTION_ORDER, DIRECTION_STYLE } from '../format'
import type { Change, ChangeType, Direction, VersionComparison } from '../types'
import type { Explaining } from '../useComparison'
import ChangeList from './ChangeList'
import { ErrorNote } from './Dialog'
import { FOCUS, ICON_BUTTON } from './styles'

export interface ChangeFilter {
  type: ChangeType | 'all'
  /** Null: whatever it does to the rule. */
  direction: Direction | null
}

export const NO_FILTER: ChangeFilter = { type: 'all', direction: null }

export const passes = ({ type, direction }: ChangeFilter, change: Change): boolean =>
  (type === 'all' || change.type === type) && (direction === null || change.meaning?.direction === direction)

interface SelectionProps {
  /** Only those the filter lets through. */
  changes: readonly Change[]
  selectedId: number | null
  onSelect: (changeId: number) => void
}

/** Steps through the changes one by one. */
export function ChangeStepper({ changes, selectedId, onSelect }: SelectionProps) {
  const at = changes.findIndex((c) => c.id === selectedId)
  return (
    <div className="flex items-center gap-1">
      <p data-testid="position" className="text-xs font-semibold text-slate-700 tabular-nums whitespace-nowrap mr-1">
        {at === -1 ? `${changes.length} ${changes.length === 1 ? 'change' : 'changes'}` : `${at + 1} of ${changes.length}`}
      </p>
      <button type="button" aria-label="Previous change" title="Previous change" disabled={at <= 0} onClick={() => onSelect(changes[at - 1].id)} className={ICON_BUTTON}>
        <CaretUpIcon size={16} weight="bold" />
      </button>
      <button type="button" aria-label="Next change" title="Next change" disabled={at >= changes.length - 1} onClick={() => onSelect(changes[at + 1].id)} className={ICON_BUTTON}>
        <CaretDownIcon size={16} weight="bold" />
      </button>
    </div>
  )
}

interface ChipProps {
  label: string
  count: number
  dot?: string
  isOn: boolean
  onClick: () => void
}

function Chip({ label, count, dot, isOn, onClick }: ChipProps) {
  return (
    <button type="button" aria-pressed={isOn} onClick={onClick}
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-2xs font-semibold rounded-full border transition-colors ${FOCUS} ${
        isOn ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
      }`}>
      {dot && <span className={`w-2 h-2 rounded-full ${dot}`} aria-hidden />}
      {label} <span className="tabular-nums">{count}</span>
    </button>
  )
}

interface ChangePanelProps extends SelectionProps {
  comparison: VersionComparison
  filter: ChangeFilter
  onFilter: (filter: ChangeFilter) => void
  explaining: Explaining
  onExplain: () => void
}

export default function ChangePanel({ comparison, filter, onFilter, explaining, onExplain, ...selection }: ChangePanelProps) {
  const { changes: all, counts, unjudged, canAsk } = comparison
  if (all.length === 0) {
    return <p className="text-sm text-slate-500 text-center px-6 py-10">The wording is the same in both versions. Only the layout or the file changed.</p>
  }
  const directions = DIRECTION_ORDER
    .map((direction) => ({ direction, count: all.filter((c) => c.meaning?.direction === direction).length }))
    .filter(({ count }) => count > 0)
  return (
    <>
      <div className="px-4 py-3 space-y-2 border-b border-slate-200 shrink-0">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Kinds of change">
          <Chip label="All" count={all.length} isOn={filter.type === 'all' && filter.direction === null} onClick={() => onFilter(NO_FILTER)} />
          {CHANGE_ORDER.filter((type) => counts[type] > 0).map((type) => (
            <Chip key={type} label={CHANGE_STYLE[type].label} count={counts[type]} dot={CHANGE_STYLE[type].dot} isOn={filter.type === type}
              onClick={() => onFilter({ ...filter, type: filter.type === type ? 'all' : type })} />
          ))}
        </div>
        {directions.length > 0 && (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="What it does to the rule">
            {directions.map(({ direction, count }) => (
              <Chip key={direction} label={DIRECTION_STYLE[direction].label} count={count} dot={DIRECTION_STYLE[direction].dot} isOn={filter.direction === direction}
                onClick={() => onFilter({ ...filter, direction: filter.direction === direction ? null : direction })} />
            ))}
          </div>
        )}
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto">
        {(unjudged > 0 || explaining.problem) && <Unexplained count={unjudged} canAsk={canAsk} explaining={explaining} onExplain={onExplain} />}
        {selection.changes.length === 0
          ? <p className="text-sm text-slate-500 text-center px-6 py-10">No change is both of these. Choose All to see every change.</p>
          : <ChangeList {...selection} />}
      </div>
    </>
  )
}

interface UnexplainedProps {
  count: number
  canAsk: boolean
  explaining: Explaining
  onExplain: () => void
}

/** The changes that the fixed rules cannot judge. */
function Unexplained({ count, canAsk, explaining: { busy, problem }, onExplain }: UnexplainedProps) {
  const changes = `${count} ${count === 1 ? 'change' : 'changes'}`
  return (
    <div className="px-4 py-3 space-y-2 bg-slate-50 border-b border-slate-200">
      {count > 0 && !canAsk && <p className="text-xs text-slate-600">{changes} {count === 1 ? 'is' : 'are'} not explained: the wording alone does not say what it does to the rule.</p>}
      {count > 0 && canAsk && (
        <>
          <Button variant="secondary" size="xs" onClick={onExplain} disabled={busy}>
            <SparkleIcon size={14} aria-hidden />{busy ? 'Explaining…' : `Explain ${changes} with AI`}
          </Button>
          <p className="text-2xs text-slate-500">
            {busy ? `AI is reading the changes: ${count} left. A long document can take several minutes.` : 'The wording alone does not say whether these make the rule stricter or looser.'}
          </p>
        </>
      )}
      {problem && <ErrorNote>{problem}</ErrorNote>}
    </div>
  )
}
