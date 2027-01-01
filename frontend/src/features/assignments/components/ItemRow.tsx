import type { User } from '../../../types'
import { holds, setItem, type WorkDraft } from '../sectionTicks'
import type { WorkItem } from '../types'
import AuditorTicks from './AuditorTicks'
import NobodyAssigned from './NobodyAssigned'

interface Props {
  item: WorkItem
  auditors: readonly User[]
  draft: WorkDraft
  locked: boolean
  onChange: (edit: (draft: WorkDraft) => WorkDraft) => void
}

export default function ItemRow({ item, auditors, draft, locked, onChange }: Props) {
  const name = item.code ?? item.text
  const isHeld = (userId: string): boolean => holds(draft, item.itemId, userId)
  return (
    <li className="flex flex-col md:flex-row md:items-center gap-1 md:gap-4 pl-9 md:pl-11 pr-4 md:pr-6 py-2.5 bg-slate-50/60">
      <p className="flex-1 min-w-0 text-xs leading-relaxed text-slate-600">
        {item.code && <span className="font-mono text-slate-400 mr-2">{item.code}</span>}{item.text}
      </p>
      <div className="flex flex-wrap md:flex-nowrap items-center gap-x-4 shrink-0">
        <AuditorTicks auditors={auditors} subject={name} disabled={locked} tickFor={(userId) => (isHeld(userId) ? 'all' : 'none')}
          onChange={(userId, checked) => onChange((d) => setItem(d, item.itemId, userId, checked))} />
        <NobodyAssigned show={!auditors.some((a) => isHeld(a.id))} />
      </div>
    </li>
  )
}
