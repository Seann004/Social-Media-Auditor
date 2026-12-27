import { useCallback, useEffect, useState } from 'react'
import { compareVersions, messageOf } from './api'
import type { VersionComparison } from './types'

export function useComparison(guidelineId: string, from: string, to: string) {
  const [comparison, setComparison] = useState<VersionComparison | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setComparison(null)
    setError(null)
    compareVersions(guidelineId, from, to, controller.signal)
      .then((done) => !controller.signal.aborted && setComparison(done))
      .catch((err: unknown) => !controller.signal.aborted && setError(messageOf(err)))
    return () => controller.abort()
  }, [guidelineId, from, to, attempt])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  return { comparison, error, retry }
}
