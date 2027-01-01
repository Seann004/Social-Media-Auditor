import { useEffect, useState } from 'react'
import { CheckIcon as Check, FilePdfIcon as FilePdf, PlayIcon as Play } from '@phosphor-icons/react'
import { estimateRunProgress, type StepState } from '../runProgress'
import type { RunProgress } from '../wholeDocumentApi'

interface WholeDocumentStartProps {
  fileName: string
  pages: number
  chars: number
  estimateUsd: number
  onStart: () => void
  busy: boolean
  /** 'quick' when no Claude key is set: the free Groq Quick draft runs instead, so there is no cost. */
  mode?: 'claude' | 'quick'
}

/** Before a paid "Full document" run: what will be read and roughly what it costs, with a Start button. */
export default function WholeDocumentStart({ fileName, pages, chars, estimateUsd, onStart, busy, mode = 'claude' }: WholeDocumentStartProps) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-5 py-8 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-red-100 bg-red-50">
        <FilePdf size={20} className="text-red-500" />
      </div>
      <div className="w-full max-w-sm">
        <p className="break-all text-sm font-bold text-slate-800">{fileName}</p>
        <p className="mt-1 text-xs text-slate-400">
          {pages} {pages === 1 ? 'page' : 'pages'} · {chars.toLocaleString('en-US')} characters
        </p>
        {mode === 'claude' ? (
          <>
            <p className="mt-3 text-sm font-medium text-slate-600">Estimated cost: about ${estimateUsd.toFixed(2)}</p>
            <p className="mt-1 text-xs text-slate-400">Claude lists the document's requirements, then writes and reviews one check for each. This can take several minutes.</p>
          </>
        ) : (
          <p className="mt-3 text-xs text-slate-500">
            No Claude key is set on the server, so the free Quick draft (Groq) will be used: it reads about 100,000 characters and gives up to 12 items.
          </p>
        )}
      </div>
      <button
        type="button"
        onClick={onStart}
        disabled={busy}
        className="flex items-center gap-2 rounded-xl bg-blue-600 px-6 py-2.5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:opacity-50"
      >
        <Play size={14} weight="fill" />
        {mode === 'claude' ? 'Start' : 'Start (Quick draft)'}
      </button>
    </div>
  )
}

const pad = (n: number) => String(n).padStart(2, '0')

const STEP_STYLE: Record<StepState, string> = {
  done: 'text-slate-500',
  current: 'font-semibold text-blue-700',
  waiting: 'text-slate-400',
}

function StepMark({ state }: { state: StepState }) {
  if (state === 'done') return <Check size={12} weight="bold" className="text-blue-600" aria-hidden="true" />
  if (state === 'current') return <span className="h-2 w-2 animate-pulse rounded-full bg-blue-600" aria-hidden="true" />
  return <span className="h-2 w-2 rounded-full border border-slate-300" aria-hidden="true" />
}

/**
 * The waiting screen of a Claude run: the real step the server reports, a bar that fills by step, the time so far
 * and an estimate of the time left. The clock counts from when the run started on the server.
 */
export function WholeDocumentProgress({ startedAt, progress, chars }: { startedAt: number; progress?: RunProgress; chars: number }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  const elapsedMs = Math.max(0, now - startedAt)
  const seconds = Math.floor(elapsedMs / 1000)
  const estimate = estimateRunProgress({ progress, elapsedMs, chars, nowMs: now })
  const percent = Math.round(estimate.percent)
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-2 py-8 text-center">
      <p className="text-lg font-bold text-slate-800">Reading the whole document…</p>
      <div className="w-full max-w-md space-y-2">
        <p className="text-sm font-semibold text-slate-700">{estimate.label}</p>
        <div
          role="progressbar"
          aria-label={estimate.label}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="h-2 w-full overflow-hidden rounded-full bg-blue-100"
        >
          <div className="h-full rounded-full bg-blue-600 transition-[width] duration-700" style={{ width: `${percent}%` }} />
        </div>
        <p className="text-xs text-slate-500">
          {`${Math.floor(seconds / 60)}:${pad(seconds % 60)} so far · ${estimate.timeLeft}`}
        </p>
      </div>
      <ol className="flex max-w-xl flex-wrap justify-center gap-x-4 gap-y-1.5">
        {estimate.steps.map((step) => (
          <li
            key={step.key}
            data-state={step.state}
            aria-current={step.state === 'current' ? 'step' : undefined}
            className={`flex items-center gap-1.5 text-xs ${STEP_STYLE[step.state]}`}
          >
            <StepMark state={step.state} />
            {step.label}
          </li>
        ))}
      </ol>
      <p className="max-w-sm text-xs text-slate-400">
        If you leave this page, choose the same PDF and press Start again: the run still going on the server is picked
        up, not paid for twice.
      </p>
    </div>
  )
}
