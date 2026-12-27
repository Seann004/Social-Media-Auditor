import { limitText, priceText } from '../auditState'
import type { AuditOffer } from '../types'

interface Props {
  platform: string
  /** What the audit would cost: the box shows only for an app that is connected. */
  offer: AuditOffer
  checked: boolean
  onChange(checked: boolean): void
}

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

/** On the page that creates a project: audits it as soon as it exists. */
export default function AutoAuditTick({ platform, offer, checked, onChange }: Props) {
  const price = priceText(offer)
  const from = offer.from === null ? '' : ` (from "${offer.from}")`
  const cost = price === null ? '' : ` ${capital([price, limitText(offer)].filter((part) => part !== null).join(', '))}.`
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 hover:bg-slate-50">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        aria-label="Audit it automatically"
        aria-describedby="auto-audit-note"
        className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-blue-600 focus:ring-2 focus:ring-blue-500"
      />
      <span className="min-w-0">
        <span className="block text-sm font-medium text-slate-800">Audit it automatically</span>
        <span id="auto-audit-note" className="mt-0.5 block break-words text-xs text-slate-500">
          {`${platform} is connected${from}.${cost}`}
        </span>
      </span>
    </label>
  )
}
