import { useCallback, useEffect, useState } from 'react'
import { fetchTracking, messageOf } from './api'
import type { TrackingState } from './types'

/** A guideline's source, versions and checks, with the state each change sends back. */
export function useTracking(guidelineId: string) {
  const [state, setState] = useState<TrackingState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setState(null)
    setError(null)
    fetchTracking(guidelineId, controller.signal)
      .then((loaded) => !controller.signal.aborted && setState(loaded))
      .catch((err: unknown) => !controller.signal.aborted && setError(messageOf(err)))
    return () => controller.abort()
  }, [guidelineId, attempt])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  return { state, setState, error, retry }
}
