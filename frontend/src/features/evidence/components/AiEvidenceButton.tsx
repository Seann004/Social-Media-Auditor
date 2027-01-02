import { useId, type RefObject } from 'react'
import { RobotIcon as Robot, SpinnerIcon as Spinner } from '@phosphor-icons/react'
import type { BarStatus } from '../barStatus'

const ATTENTION: Partial<Record<BarStatus['tone'], string>> = {
  amber: 'bg-amber-100 text-amber-800',
  rose: 'bg-rose-100 text-rose-700',
}

interface Props {
  status: BarStatus
  open: boolean
  drawerId: string
  onOpen(): void
  openerRef: RefObject<HTMLButtonElement>
}

/** Opens the AI checks. It speaks up only while a check runs or when something needs the auditor. */
export default function AiEvidenceButton({ status, open, drawerId, onOpen, openerRef }: Props) {
  const statusId = useId()
  const attention = ATTENTION[status.tone]
  const says = status.running || attention !== undefined
  return (
    <section aria-label="AI evidence assessment" className="min-w-0">
      <button
        ref={openerRef}
        type="button"
        onClick={onOpen}
        aria-label="Open AI evidence"
        aria-describedby={says ? statusId : undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={drawerId}
        className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
      >
        {status.running && !attention
          ? <Spinner size={14} className="shrink-0 animate-spin" aria-hidden="true" />
          : <Robot size={14} weight="fill" className="shrink-0" aria-hidden="true" />}
        <span className="shrink-0">AI evidence</span>
        {says && (
          <span id={statusId} data-running={status.running} title={status.text}
            className={`min-w-0 max-w-48 truncate font-medium tabular-nums ${attention ? `rounded-full px-2 py-0.5 ${attention}` : 'text-slate-600'}`}>
            {status.text}
          </span>
        )}
      </button>
      {/* Read out while the drawer is closed; when open, the drawer's own progress speaks. */}
      <span className="sr-only" aria-live={open ? 'off' : 'polite'}>{says ? status.text : ''}</span>
    </section>
  )
}

/** In place of the button when the AI checks cannot be used at all: why, and Try again when it can help. */
export function AiEvidenceUnavailable({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <section aria-label="AI evidence assessment" className="flex max-w-sm flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5">
      <Robot size={14} weight="fill" className="shrink-0 text-slate-400" aria-hidden="true" />
      <span className="text-xs font-semibold text-slate-600">AI evidence</span>
      <p role="alert" className="basis-full text-2xs text-slate-500">{message}</p>
      {onRetry && (
        <button type="button" onClick={onRetry}
          className="rounded text-xs font-medium text-blue-600 hover:text-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500">
          Try again
        </button>
      )}
    </section>
  )
}
