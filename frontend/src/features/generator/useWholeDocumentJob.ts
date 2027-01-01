import { useCallback, useEffect, useRef, useState } from 'react'
import { getWholeDocumentJob, startWholeDocument, type FailureReason, type RunProgress, type WholeDocumentResult } from './wholeDocumentApi'

/** Why a run failed: the server's reason for a job, or 'rejected' when the server refused to start it (400, 413). */
export type JobFailureReason = FailureReason | 'rejected'

/** The reasons that mean Claude couldn't be reached, so the free Quick draft runs instead. */
export const FALLBACK_REASONS: ReadonlySet<JobFailureReason> = new Set<JobFailureReason>(['credit', 'rate', 'failed'])

export type WholeDocumentState =
  | { kind: 'idle' }
  | { kind: 'running'; startedAt: number; progress?: RunProgress }
  | { kind: 'done'; result: WholeDocumentResult }
  | { kind: 'failed'; message: string; reason: JobFailureReason }

const messageOf = (err: unknown): string => (err instanceof Error && err.message ? err.message : 'Something went wrong. Start again.')
const REFUSED = new Set([400, 413])
/** A thrown error: refused by the server (400, 413) is 'rejected'; anything else (no answer, 5xx, a lost job) is 'failed'. */
const reasonOf = (err: unknown): JobFailureReason => {
  const status = (err as { status?: unknown } | null)?.status
  return typeof status === 'number' && REFUSED.has(status) ? 'rejected' : 'failed'
}
const failedFrom = (err: unknown): WholeDocumentState => ({ kind: 'failed', message: messageOf(err), reason: reasonOf(err) })

/** Starts a "Full document" job and asks the server about it every few seconds until it is done or failed. */
export function useWholeDocumentJob(pollMs = 3000) {
  const [state, setState] = useState<WholeDocumentState>({ kind: 'idle' })
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Bumped on reset and unmount, so an answer that arrives later is ignored.
  const generation = useRef(0)

  const stop = useCallback(() => {
    generation.current += 1
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
  }, [])

  useEffect(() => stop, [stop])

  const poll = useCallback(
    (jobId: string, gen: number) => {
      timer.current = setTimeout(async () => {
        try {
          const view = await getWholeDocumentJob(jobId)
          if (gen !== generation.current) return
          if (view.status === 'done') setState({ kind: 'done', result: view.result })
          else if (view.status === 'failed') setState({ kind: 'failed', message: view.message, reason: view.reason })
          else {
            // The server's own start time, so a run picked up after leaving the page keeps its clock.
            const startedAt = Date.parse(view.startedAt)
            setState({
              kind: 'running',
              startedAt: Number.isNaN(startedAt) ? Date.now() : startedAt,
              ...(view.progress ? { progress: view.progress } : {}),
            })
            poll(jobId, gen)
          }
        } catch (err) {
          if (gen === generation.current) setState(failedFrom(err))
        }
      }, pollMs)
    },
    [pollMs],
  )

  const start = useCallback(
    async (text: string) => {
      stop()
      const gen = generation.current
      setState({ kind: 'running', startedAt: Date.now() })
      try {
        const { jobId } = await startWholeDocument(text)
        if (gen === generation.current) poll(jobId, gen)
      } catch (err) {
        if (gen === generation.current) setState(failedFrom(err))
      }
    },
    [poll, stop],
  )

  const reset = useCallback(() => {
    stop()
    setState({ kind: 'idle' })
  }, [stop])

  return { state, start, reset }
}
