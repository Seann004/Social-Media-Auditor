import { useId } from 'react'
import { ImagesIcon as Images, PlayIcon as Play, SpinnerIcon as Spinner } from '@phosphor-icons/react'
import { isAudit, itemsAndPrice, screensText } from '../auditState'
import type { AppSetupResponse, RunView } from '../types'
import { isRunActive } from '../useItemRun'
import { useWholeAudit } from '../useWholeAudit'

interface Props {
  projectId: string
  setup: AppSetupResponse
  /** The latest run of any kind. */
  run: RunView | null
  locked: boolean
  /** Called after an audit was started (or refused), to reload the panel. */
  onStarted(): void | Promise<void>
}

const PRIMARY =
  'inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50'
const SECONDARY =
  'rounded py-1.5 text-sm text-slate-600 underline-offset-2 hover:text-slate-900 hover:underline focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:no-underline'
const LOCKED = 'This audit is locked, so no runs can start.'
const RUNNING = 'A run is already in progress.'

/** The screens an audit reads: how many are saved, or that they are being saved now. */
function ScreensLine({ setup }: { setup: AppSetupResponse }) {
  if (setup.saving) {
    return (
      <p role="status" className="flex items-center gap-1.5 text-xs text-slate-600">
        <Spinner size={14} className="shrink-0 animate-spin text-blue-600 motion-reduce:animate-none" aria-hidden="true" />
        Saving the app's screens…
      </p>
    )
  }
  return (
    <>
      {setup.screens ? (
        <p className="flex items-center gap-1.5 text-xs text-slate-600">
          <Images size={14} className="shrink-0 text-slate-400" aria-hidden="true" />
          {screensText(setup.screens)}
        </p>
      ) : null}
      {setup.savingProblem ? <p className="text-xs text-amber-700">{setup.savingProblem}</p> : null}
    </>
  )
}

/** The audit of the whole checklist: what it covers and costs, and the one press that starts it. How far it is shows above. */
export default function WholeAudit({ projectId, setup, run, locked, onStarted }: Props) {
  const { offer, problem, retry, busy, message, start } = useWholeAudit({ projectId, run, setup, onStarted })
  const reasonId = useId()
  const running = isRunActive(run)
  if (running && isAudit(run)) {
    return (
      <div className="space-y-1">
        <p className="text-xs text-slate-600">The whole checklist is being audited. How far it is shows at the top.</p>
        {setup.saving ? <ScreensLine setup={setup} /> : null}
      </div>
    )
  }

  const reason = locked ? LOCKED : running ? RUNNING : (offer?.reason ?? null)
  const button = { type: 'button', disabled: reason !== null || busy, 'aria-describedby': reason ? reasonId : undefined } as const
  const left = offer?.unfinished ?? 0
  return (
    <section aria-label="Whole checklist" className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <div className="space-y-1">
        <h4 className="text-sm font-semibold text-slate-900">Whole checklist</h4>
        {offer ? <p className="text-xs tabular-nums text-slate-700">{itemsAndPrice(offer)}</p> : null}
        <ScreensLine setup={setup} />
      </div>
      {message ? <p role="alert" className="text-xs text-rose-600">{message}</p> : null}
      {problem ? (
        <p className="flex flex-wrap items-center gap-2 text-xs text-rose-600">
          {problem}
          <button type="button" onClick={retry} className="rounded text-blue-600 hover:text-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500">
            Try again
          </button>
        </p>
      ) : null}
      {offer && !locked ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {left > 0 ? (
            <button key="left" {...button} onClick={() => void start('unfinished')} className={PRIMARY}>
              <Play size={14} weight="fill" aria-hidden="true" />
              Audit the {left} left
            </button>
          ) : null}
          <button key="all" {...button} onClick={() => void start('all')} className={left > 0 ? SECONDARY : PRIMARY}>
            {left > 0 ? null : <Play size={14} weight="fill" aria-hidden="true" />}
            Audit this checklist
          </button>
        </div>
      ) : null}
      {reason ? <p id={reasonId} className="text-xs text-slate-600">{reason}</p> : null}
    </section>
  )
}
