import { useCallback, useEffect, useState } from 'react'
import { fetchTracking, messageOf } from './api'
import type { GuidelineVersion, TrackingState } from './types'

const LOOK_AGAIN_MS = 4000
/** Working out the checklist updates takes AI a minute or two. Older than this, it was cut off, and the server does it again later. */
const PREPARING_MS = 10 * 60 * 1000

const isPreparing = ({ preparing, createdAt }: GuidelineVersion): boolean => preparing && Date.now() - new Date(createdAt).getTime() < PREPARING_MS

/** A guideline's source, versions and checks, with the state each change sends back. */
export function useTracking(guidelineId: string) {
  const [state, setState] = useState<TrackingState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const preparing = state?.versions.some(isPreparing) ?? false

  useEffect(() => {
    const controller = new AbortController()
    setState(null)
    setError(null)
    fetchTracking(guidelineId, controller.signal)
      .then((loaded) => !controller.signal.aborted && setState(loaded))
      .catch((err: unknown) => !controller.signal.aborted && setError(messageOf(err)))
    return () => controller.abort()
  }, [guidelineId, attempt])

  // Looks again until the server is done. Every answer is a new state, which starts the next wait.
  useEffect(() => {
    if (!preparing) return
    let cancelled = false
    const again = () => {
      timer = setTimeout(() => {
        fetchTracking(guidelineId)
          // What was changed here in the meantime is newer than this answer.
          .then((loaded) => !cancelled && setState((now) => (now === state ? loaded : now)))
          .catch(() => !cancelled && again())
      }, LOOK_AGAIN_MS)
    }
    let timer: ReturnType<typeof setTimeout>
    again()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [guidelineId, preparing, state])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  return { state, setState, error, retry, preparing }
}
