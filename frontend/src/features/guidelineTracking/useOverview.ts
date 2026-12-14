import { useEffect, useState } from 'react'
import { fetchOverview } from './api'
import type { GuidelineOverview } from './types'

const NOTHING: ReadonlyMap<string, GuidelineOverview> = new Map()

/** What is tracked for each guideline, by guideline id. The library works without it, so a failure only leaves the badges out. */
export function useOverview(): ReadonlyMap<string, GuidelineOverview> {
  const [overview, setOverview] = useState(NOTHING)
  useEffect(() => {
    let cancelled = false
    fetchOverview()
      .then((rows) => !cancelled && setOverview(new Map(rows.map((row) => [row.guidelineId, row]))))
      .catch((err: unknown) => console.error('The guidelines’ version badges could not be loaded:', err))
    return () => {
      cancelled = true
    }
  }, [])
  return overview
}
