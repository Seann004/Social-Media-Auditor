import { useId } from 'react'
import Button from '../../../components/ui/Button'
import type { WorkItem } from '../types'

interface Props {
  items: readonly WorkItem[]
  /** Not given while the audit is locked. */
  onTurnOn?: (itemId: string) => void
  /** An item is being turned on or off. */
  busy: boolean
}

/** The items of a section that are turned off, under the ones that are audited. */
export default function ItemsNotAudited({ items, onTurnOn, busy }: Props) {
  const headingId = useId()
  if (items.length === 0) return null
  return (
    <section aria-labelledby={headingId} className="mt-6">
      <h3 id={headingId} className="text-xs font-semibold text-slate-500 mb-2">Not audited</h3>
      <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl bg-slate-50 overflow-hidden">
        {items.map(({ itemId, code, text }) => (
          <li key={itemId} className="flex items-center gap-4 px-6 py-3">
            <p className="flex-1 min-w-0 text-sm text-slate-500">{code && <span className="font-mono text-xs mr-2">{code}</span>}<span>{text}</span></p>
            {onTurnOn && <Button variant="secondary" size="xs" className="shrink-0" aria-label={`Turn on ${text}`} disabled={busy} onClick={() => onTurnOn(itemId)}>Turn on</Button>}
          </li>
        ))}
      </ul>
    </section>
  )
}
