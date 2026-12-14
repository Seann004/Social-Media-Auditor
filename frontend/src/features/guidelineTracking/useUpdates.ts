import { useCallback, useEffect, useState } from 'react'
import { fetchUpdates, messageOf } from './api'
import type { ChecklistUpdate } from './types'

/** The checklist updates of a guideline, decided and undecided, with the list each decision sends back. */
export function useUpdates(guidelineId: string) {
  const [updates, setUpdates] = useState<readonly ChecklistUpdate[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setUpdates(null)
    setError(null)
    fetchUpdates(guidelineId, controller.signal)
      .then(({ suggestions }) => !controller.signal.aborted && setUpdates(suggestions))
      .catch((err: unknown) => !controller.signal.aborted && setError(messageOf(err)))
    return () => controller.abort()
  }, [guidelineId, attempt])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  return { updates, setUpdates, error, retry }
}
