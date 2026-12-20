import { CaretDownIcon, CaretUpIcon, SparkleIcon } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import type { Change, VersionComparison } from '../types'
import type { Explaining } from '../useComparison'
import ChangeList from './ChangeList'
import { ErrorNote } from './Dialog'
import { ICON_BUTTON } from './styles'

interface SelectionProps {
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

interface ChangePanelProps extends SelectionProps {
  comparison: VersionComparison
  explaining: Explaining
  onExplain: () => void
}

export default function ChangePanel({ comparison, explaining, onExplain, ...selection }: ChangePanelProps) {
  const { changes: all, unjudged, canAsk } = comparison
  if (all.length === 0) {
    return <p className="text-sm text-slate-500 text-center px-6 py-10">The wording is the same in both versions. Only the layout or the file changed.</p>
  }
  return (
    <>
      <div className="flex-1 min-h-0 overflow-y-auto">
        {(unjudged > 0 || explaining.problem) && <Unexplained count={unjudged} canAsk={canAsk} explaining={explaining} onExplain={onExplain} />}
        <ChangeList {...selection} />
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
            {busy ? `AI is reading the changes: ${count} left. A long document can take several minutes.` : 'AI says in a line what each change means for the rule.'}
          </p>
        </>
      )}
      {problem && <ErrorNote>{problem}</ErrorNote>}
    </div>
  )
}
