import { useLocation } from 'react-router-dom'

/** What the page that creates a project hands on when the project exists, but its audit was refused. */
export interface AuditNotStartedState {
  auditNotStarted: string
}

/** On the page of a project that was created just now: why its audit didn't start. Over once the project has a run. */
export default function AuditNotStarted({ hasRun }: { hasRun: boolean }) {
  const reason = (useLocation().state as Partial<AuditNotStartedState> | null)?.auditNotStarted
  if (!reason || hasRun) return null
  return (
    <p role="alert" className="border-b border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 md:px-8">
      {`The project was created, but its audit didn't start. ${reason}`}
    </p>
  )
}
