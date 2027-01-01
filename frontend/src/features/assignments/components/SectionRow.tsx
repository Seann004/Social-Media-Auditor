import { CaretRightIcon as CaretRight } from '@phosphor-icons/react'
import type { User } from '../../../types'
import { holds, setSection, tickOf, type WorkDraft } from '../sectionTicks'
import type { WorkItem } from '../types'
import AuditorTicks from './AuditorTicks'
import ItemRow from './ItemRow'
import NobodyAssigned from './NobodyAssigned'

interface Props {
  name: string
  items: readonly WorkItem[]
  auditors: readonly User[]
  draft: WorkDraft
  locked: boolean
  isOpen: boolean
  onToggle: () => void
  onChange: (edit: (draft: WorkDraft) => WorkDraft) => void
}

/** How many of a section's items have nobody. */
const withNobody = (draft: WorkDraft, items: readonly WorkItem[], auditors: readonly User[]): number =>
  items.filter((i) => !auditors.some((a) => holds(draft, i.itemId, a.id))).length

export default function SectionRow({ name, items, auditors, draft, locked, isOpen, onToggle, onChange }: Props) {
  const ids = items.map((i) => i.itemId)
  const nobody = withNobody(draft, items, auditors)
  return (
    <li>
      <div className="flex flex-col md:flex-row md:items-center gap-1 md:gap-4 px-4 md:px-6 py-3">
        <button type="button" onClick={onToggle} aria-expanded={isOpen} aria-label={`${isOpen ? 'Hide' : 'Show'} the items of ${name}`}
          className="flex items-center gap-2 min-w-0 flex-1 py-1 text-left rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600">
          <CaretRight size={12} weight="bold" className={`shrink-0 text-slate-400 transition-transform ${isOpen ? 'rotate-90' : ''}`} />
          <span className="text-sm font-medium min-w-0 text-slate-700">{name}</span>
          <span className="text-2xs text-slate-400 tabular-nums whitespace-nowrap shrink-0">{`${ids.length} ${ids.length === 1 ? 'item' : 'items'}`}</span>
        </button>
        <div className="flex flex-wrap md:flex-nowrap items-center gap-x-4 pl-5 md:pl-0 shrink-0">
          <AuditorTicks auditors={auditors} subject={name} disabled={locked} tickFor={(userId) => tickOf(ids, (id) => holds(draft, id, userId))}
            onChange={(userId, checked) => onChange((d) => setSection(d, ids, userId, checked))} />
          <NobodyAssigned show={nobody > 0} label={nobody === ids.length ? 'Nobody assigned' : `${nobody} with nobody`} />
        </div>
      </div>
      {isOpen && (
        <ul className="divide-y divide-slate-100 border-t border-slate-100">
          {items.map((item) => <ItemRow key={item.itemId} item={item} auditors={auditors} draft={draft} locked={locked} onChange={onChange} />)}
        </ul>
      )}
    </li>
  )
}
