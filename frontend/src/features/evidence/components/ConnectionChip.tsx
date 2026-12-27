import { CheckCircleIcon as CheckCircle, PlugsIcon as Plugs, WarningIcon as Warning } from '@phosphor-icons/react'
import type { TestAccountView } from '../types'

const LOOK = {
  connected: { text: 'Connected', tone: 'bg-emerald-50 text-emerald-700 ring-emerald-200', Icon: CheckCircle },
  not_connected: { text: 'Not connected', tone: 'bg-slate-100 text-slate-600 ring-slate-200', Icon: Plugs },
  needs_reconnect: { text: 'Needs reconnect', tone: 'bg-amber-50 text-amber-700 ring-amber-200', Icon: Warning },
} as const

const day = (iso: string): string => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

/** Whether SafetyAudit can use the account by itself: "Connected · checked 26 Dec", "Not connected" or "Needs reconnect". */
export default function ConnectionChip({ account }: { account: Pick<TestAccountView, 'connection' | 'connectionCheckedAt'> }) {
  // A server that is still being updated doesn't tell yet.
  const { text, tone, Icon } = LOOK[account.connection] ?? LOOK.not_connected
  const checked = account.connection === 'connected' && account.connectionCheckedAt ? ` · checked ${day(account.connectionCheckedAt)}` : ''
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-px text-2xs font-medium ring-1 ${tone}`}>
      <Icon size={10} weight="bold" aria-hidden="true" />
      {`${text}${checked}`}
    </span>
  )
}
