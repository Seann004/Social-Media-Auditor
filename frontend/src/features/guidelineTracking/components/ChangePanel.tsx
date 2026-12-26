import { useId, type KeyboardEvent } from 'react'
import { CaretDownIcon, CaretUpIcon, SparkleIcon } from '@phosphor-icons/react'
import Button from '../../../components/ui/Button'
import type { Kind, KindList } from '../changeKinds'
import type { Change, VersionComparison } from '../types'
import type { Explaining } from '../useComparison'
import ChangeList from './ChangeList'
import { ErrorNote } from './Dialog'
import { ICON_BUTTON, tabClass } from './styles'

interface SelectionProps {
  selectedId: number | null
  onSelect: (changeId: number) => void
}

/** Steps through the changes one by one. */
export function ChangeStepper({ changes, selectedId, onSelect }: SelectionProps & { changes: readonly Change[] }) {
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

const KINDS: readonly (readonly [Kind, string])[] = [['rule', 'Rule changes'], ['wording', 'Wording changes']]

interface ChangePanelProps extends SelectionProps {
  comparison: VersionComparison
  explaining: Explaining
  onExplain: () => void
  split: Record<Kind, KindList>
  /** The open tab. */
  kind: Kind
  onKind: (kind: Kind) => void
}

export default function ChangePanel({ comparison, explaining, onExplain, split, kind, onKind, ...selection }: ChangePanelProps) {
  const ids = useId()
  const { changes: all, unjudged, canAsk } = comparison
  if (all.length === 0) {
    return <p className="text-sm text-slate-500 text-center px-6 py-10">The wording is the same in both versions. Only the layout or the file changed.</p>
  }
  const { unchecked, items, count } = split[kind]
  return (
    <>
      <KindTabs ids={ids} split={split} kind={kind} onKind={onKind} />
      <div role="tabpanel" id={`${ids}-panel`} aria-labelledby={`${ids}-${kind}`} className="flex-1 min-h-0 overflow-y-auto">
        {kind === 'rule' && (unjudged > 0 || explaining.problem) && <Unexplained count={unjudged} canAsk={canAsk} explaining={explaining} onExplain={onExplain} />}
        {unchecked.length > 0 && (
          <>
            <ListHeading>Not checked yet</ListHeading>
            <ChangeList label="Not checked yet" items={unchecked} {...selection} />
            {items.length > 0 && <ListHeading>Changes a rule</ListHeading>}
          </>
        )}
        {items.length > 0 && <ChangeList label={kind === 'rule' ? 'Rule changes' : 'Wording changes'} items={items} {...selection} />}
        {count === 0 && <p className="text-sm text-slate-500 text-center px-6 py-10">{kind === 'rule' ? 'No rule changes.' : 'No wording changes.'}</p>}
      </div>
    </>
  )
}

interface KindTabsProps {
  /** Makes the tabs' and the panel's ids unique on the page. */
  ids: string
  split: Record<Kind, KindList>
  kind: Kind
  onKind: (kind: Kind) => void
}

/** Rule changes first, wording-only changes in a tab of their own. */
function KindTabs({ ids, split, kind, onKind }: KindTabsProps) {
  // The arrow keys move between the two tabs, as in any row of tabs.
  const move = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const other: Kind = kind === 'rule' ? 'wording' : 'rule'
    onKind(other)
    document.getElementById(`${ids}-${other}`)?.focus()
  }
  return (
    <div role="tablist" aria-label="Kind of change" onKeyDown={move} className="flex border-b border-slate-200 bg-white shrink-0">
      {KINDS.map(([key, label]) => (
        <button
          key={key}
          type="button"
          role="tab"
          id={`${ids}-${key}`}
          aria-controls={`${ids}-panel`}
          aria-selected={kind === key}
          tabIndex={kind === key ? 0 : -1}
          onClick={() => onKind(key)}
          className={tabClass(kind === key)}
        >
          {label} <span className="tabular-nums">({split[key].count})</span>
        </button>
      ))}
    </div>
  )
}

function ListHeading({ children }: { children: string }) {
  return <h3 className="px-4 pt-3 pb-1.5 text-2xs font-semibold uppercase tracking-wide text-slate-500 border-b border-slate-100">{children}</h3>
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
