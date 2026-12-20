import { useCallback, useEffect, useRef, useState } from 'react'
import { getWholeDocumentJob, startWholeDocument, type WholeDocumentResult } from './wholeDocumentApi'

export type WholeDocumentState =
  | { kind: 'idle' }
  | { kind: 'running'; startedAt: number }
  | { kind: 'done'; result: WholeDocumentResult }
  | { kind: 'failed'; message: string }

const messageOf = (err: unknown): string => (err instanceof Error && err.message ? err.message : 'Something went wrong. Start again.')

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
          else if (view.status === 'failed') setState({ kind: 'failed', message: view.message })
          else poll(jobId, gen)
        } catch (err) {
          if (gen === generation.current) setState({ kind: 'failed', message: messageOf(err) })
        }
      }, pollMs)
    },
    [pollMs],
  )

  const start = useCallback(
    async (text: string, platform: string) => {
      stop()
      const gen = generation.current
      setState({ kind: 'running', startedAt: Date.now() })
      try {
        const { jobId } = await startWholeDocument(text, platform)
        if (gen === generation.current) poll(jobId, gen)
      } catch (err) {
        if (gen === generation.current) setState({ kind: 'failed', message: messageOf(err) })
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
