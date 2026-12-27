import { useCallback, useEffect, useState } from 'react'
import { fetchChecklistUpdate } from './api'
import type { ChecklistUpdateJob } from './types'

const LOOK_EVERY_MS = 5_000

/** A guideline's newest AI update of its checklist. While one runs, the server is asked again every few seconds. */
export function useChecklistUpdate(guidelineId: string) {
  const [job, setJob] = useState<ChecklistUpdateJob | null>(null)
  const [isLoaded, setIsLoaded] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const isRunning = job?.status === 'running'

  useEffect(() => {
    const controller = new AbortController()
    fetchChecklistUpdate(guidelineId, controller.signal)
      .then(({ update }) => !controller.signal.aborted && setJob(update))
      // Not worth a message: the server itself refuses what does not fit.
      .catch(() => {})
      .finally(() => !controller.signal.aborted && setIsLoaded(true))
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
  return { job, setJob, isLoaded, reload }
}
