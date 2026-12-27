import { useCallback, useEffect, useState } from 'react'
import { fetchChecklistUpdate, isNotThere, messageOf } from './api'
import type { ChecklistUpdateJob } from './types'

const LOOK_EVERY_MS = 5_000

/** A guideline's newest AI update of its checklist. While one runs, the server is asked again every few seconds. */
export function useChecklistUpdate(guidelineId: string) {
  const [job, setJob] = useState<ChecklistUpdateJob | null>(null)
  const [isLoaded, setIsLoaded] = useState(false)
  const [isOffered, setIsOffered] = useState(true)
  /** Why it is not known whether an update runs or waits for its review. */
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const isRunning = job?.status === 'running'

  useEffect(() => {
    const controller = new AbortController()
    const loaded = (update: ChecklistUpdateJob | null, offered: boolean) => {
      if (controller.signal.aborted) return
      setJob(update)
      setIsOffered(offered)
      setError(null)
      setIsLoaded(true)
    }
    fetchChecklistUpdate(guidelineId, controller.signal).then(
      ({ update }) => loaded(update, true),
      (err: unknown) => {
        if (isNotThere(err)) loaded(null, false)
        else if (!controller.signal.aborted) setError(messageOf(err))
      },
    )
    return () => controller.abort()
  }, [guidelineId, attempt])

  useEffect(() => {
    if (!isRunning) return
    const controller = new AbortController()
    const timer = setInterval(() => {
      fetchChecklistUpdate(guidelineId, controller.signal)
        .then(({ update }) => !controller.signal.aborted && setJob(update))
        // The next look may work.
        .catch(() => {})
    }, LOOK_EVERY_MS)
    return () => {
      clearInterval(timer)
      controller.abort()
    }
  }, [guidelineId, isRunning])

  const reload = useCallback(() => setAttempt((n) => n + 1), [])
  return { job, setJob, isLoaded, isOffered, error, reload }
}
