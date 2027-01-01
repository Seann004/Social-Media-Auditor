import type { PanelMode, RunView } from '../types'
import { isRunActive } from '../useItemRun'
import { useReportWaiting } from '../liveWaiting'
import { useLiveRun } from '../useLiveRun'
import LivePictureView from './LivePicture'

const WAITING: Record<PanelMode, { title: string; note: string }> = {
  run: { title: 'Waiting for you', note: 'SafetyAudit never solves this itself. Clear it here and the check carries on.' },
  setup: { title: 'Waiting for the auditor', note: 'An auditor on this project can clear this. SafetyAudit never solves it itself.' },
}

const leftWords = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} left`

interface Props {
  mode: PanelMode
  projectId: string
  /** The project's latest run: the live view shows only while an app run is going. */
  run: RunView | null
}

/** The live view of a running app check: watch it, and, as an auditor, clear a bot check in the picture while the run waits. */
export default function LiveRunView({ mode, projectId, run }: Props) {
  const runId = run !== null && run.source === 'app' && isRunActive(run) ? run.id : null
  const live = useLiveRun(projectId, runId)
  const waiting = live.state?.waiting ?? null
  useReportWaiting(runId !== null && waiting !== null)
  if (runId === null) return null

  return (
    <section aria-label="Live view" className="mt-3 rounded-lg border border-slate-200 bg-white p-3">
      {waiting ? (
        <div role="status" className="mb-2 rounded-md border border-blue-200 bg-blue-50 p-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-sm font-semibold text-blue-900">{WAITING[mode].title}</p>
            <p className="text-xs tabular-nums text-slate-600">{leftWords(waiting.secondsLeft)}</p>
          </div>
          <p className="mt-1 text-sm text-slate-700">{waiting.reason}</p>
          <p className="mt-1 text-xs text-slate-600">{WAITING[mode].note}</p>
        </div>
      ) : (
        <p className="mb-2 text-xs font-medium text-slate-600">Live view · watching the check</p>
      )}
      {live.picture ? (
        <LivePictureView picture={live.picture} interactive={mode === 'run' && waiting !== null} onClick={live.click} onDrag={live.drag} onKeys={live.keys} />
      ) : (
        <p className="text-xs text-slate-500">{live.pictureProblem ? 'The live picture could not be loaded. Trying again…' : 'Waiting for the first picture…'}</p>
      )}
      {live.sending && (
        <p aria-live="polite" className="mt-1 text-xs text-slate-500">
          Sending…
        </p>
      )}
      {live.error && (
        <p role="alert" className="mt-1 text-xs text-red-700">
          {live.error}
        </p>
      )}
    </section>
  )
}
