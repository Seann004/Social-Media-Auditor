import type { User } from '../../../types'
import { holds, setItem, setItemOn, type WorkDraft } from '../sectionTicks'
import type { WorkItem } from '../types'
import AuditorTicks from './AuditorTicks'
import NobodyAssigned from './NobodyAssigned'
import TickBox from './TickBox'

interface Props {
  item: WorkItem
  auditors: readonly User[]
  draft: WorkDraft
  locked: boolean
  onChange: (edit: (draft: WorkDraft) => WorkDraft) => void
}

export default function ItemRow({ item, auditors, draft, locked, onChange }: Props) {
  const isOn = draft.on.has(item.itemId)
  const name = item.code ?? item.text
  const isHeld = (userId: string): boolean => holds(draft, item.itemId, userId)
  return (
    <li className="flex flex-col md:flex-row md:items-center gap-1 md:gap-4 pl-8 md:pl-14 pr-4 md:pr-6 py-2.5 bg-slate-50/60">
      <div className="flex items-start gap-3 flex-1 min-w-0">
        <span className="pt-0.5 flex"><TickBox tick={isOn ? 'all' : 'none'} label={`Audit ${name}`} disabled={locked} onChange={(on) => onChange((d) => setItemOn(d, item.itemId, on))} /></span>
        <p className={`text-xs leading-relaxed min-w-0 ${isOn ? 'text-slate-600' : 'text-slate-400'}`}>
          {item.code && <span className="font-mono text-slate-400 mr-2">{item.code}</span>}{item.text}
        </p>
      </div>
      {isOn ? (
        <div className="flex flex-wrap md:flex-nowrap items-center gap-x-4 pl-7 md:pl-0 shrink-0">
          <AuditorTicks auditors={auditors} subject={name} disabled={locked} tickFor={(userId) => (isHeld(userId) ? 'all' : 'none')}
            onChange={(userId, checked) => onChange((d) => setItem(d, item.itemId, userId, checked))} />
          <NobodyAssigned show={!auditors.some((a) => isHeld(a.id))} />
        </div>
      ) : <span className="text-2xs text-slate-400 pl-7 md:pl-0 md:w-32 shrink-0">Not audited</span>}
    </li>
  )
}
