import { useState } from 'react'
import { ClockIcon as Clock, SpinnerIcon as Spinner } from '@phosphor-icons/react'
import { sentenceOf, stopAudit } from '../api'
import { auditCounts, auditStateText, isWaitingLong } from '../auditState'
import type { RunView } from '../types'

interface Props {
  run: RunView
  /** Called after Stop, to reload the panel. */
  onStopped(): void | Promise<void>
}

/** How far an audit of the whole checklist is, and Stop. */
export default function AuditProgress({ run, onStopped }: Props) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  async function stop(): Promise<void> {
    setBusy(true)
    setMessage(null)
    try {
      await stopAudit(run.projectId, run.id)
    } catch (err) {
      setMessage(sentenceOf(err))
    }
    try {
      await onStopped()
    } finally {
      setBusy(false)
    }
  }

  const isWaiting = isWaitingLong(run) && !run.audit?.stopping
  return (
    <section aria-label="Audit of the whole checklist" className="rounded-lg border border-slate-200 bg-slate-50 p-3">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div aria-live="polite" className="min-w-0 space-y-1">
          <p className="flex items-center gap-2 text-sm font-medium text-slate-900">
            {isWaiting ? (
              <Clock size={14} className="shrink-0 text-blue-600" aria-hidden="true" />
            ) : (
              <Spinner size={14} className="shrink-0 animate-spin text-blue-600 motion-reduce:animate-none" aria-hidden="true" />
            )}
            {auditStateText(run)}
          </p>
          <p className="text-xs tabular-nums text-slate-600">{auditCounts(run)}</p>
        </div>
        {run.audit?.stopping ? null : (
          <button
            type="button"
            onClick={() => void stop()}
            disabled={busy}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Stop
          </button>
        )}
      </div>
      <p className="mt-1 text-xs text-slate-500">It goes on if you close this page.</p>
      {message ? <p role="alert" className="mt-2 text-xs text-rose-600">{message}</p> : null}
    </section>
  )
}
