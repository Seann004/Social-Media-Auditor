import type { User } from '../../../types'
import type { Tick } from '../sectionTicks'
import TickBox from './TickBox'

interface Props {
  auditors: readonly User[]
  /** What the ticks are about, such as a section's name. */
  subject: string
  tickFor: (userId: string) => Tick
  disabled: boolean
  onChange: (userId: string, checked: boolean) => void
}

/** One tick for each auditor: a column each on a wide screen, a list with names on a phone. */
export default function AuditorTicks({ auditors, subject, tickFor, disabled, onChange }: Props) {
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-1 md:flex-nowrap md:gap-0 shrink-0">
      {auditors.map((auditor) => (
        <label key={auditor.id} className="flex items-center gap-2 py-1.5 md:w-20 md:justify-center md:self-stretch md:py-0 cursor-pointer">
          <TickBox tick={tickFor(auditor.id)} label={`${auditor.name} does ${subject}`} disabled={disabled} onChange={(checked) => onChange(auditor.id, checked)} />
          <span className="text-xs text-slate-600 md:hidden" aria-hidden="true">{auditor.name}</span>
        </label>
      ))}
    </div>
  )
}
