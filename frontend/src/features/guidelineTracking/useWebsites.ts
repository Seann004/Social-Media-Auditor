import { useCallback, useEffect, useState } from 'react'
import { fetchOverview, messageOf } from './api'
import type { GuidelineOverview } from './types'

/** What is tracked for each guideline, by guideline id. The last list stays while a newer one is on its way. */
export function useWebsites() {
  const [overview, setOverview] = useState<ReadonlyMap<string, GuidelineOverview> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    fetchOverview()
      .then((rows) => {
        if (cancelled) return
        setOverview(new Map(rows.map((row) => [row.guidelineId, row])))
        setError(null)
      })
      .catch((err: unknown) => !cancelled && setError(messageOf(err)))
    return () => {
      cancelled = true
    }
  }, [attempt])

  const reload = useCallback(() => setAttempt((n) => n + 1), [])
  return { overview, error, reload }
}
