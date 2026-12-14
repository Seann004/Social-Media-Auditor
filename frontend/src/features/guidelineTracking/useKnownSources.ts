import { useEffect, useState } from 'react'
import { fetchKnownSources } from './api'
import type { KnownSource } from './types'

const NONE: ReadonlyMap<string, KnownSource> = new Map()

/** The official addresses of the guidelines this app knows, by guideline id. Only a help, so a failure leaves it out. */
export function useKnownSources(isWanted: boolean): ReadonlyMap<string, KnownSource> {
  const [sources, setSources] = useState(NONE)
  useEffect(() => {
    if (!isWanted) return
    let cancelled = false
    fetchKnownSources()
      .then((found) => !cancelled && setSources(new Map(found.map((s) => [s.guidelineId, s]))))
      .catch((err: unknown) => console.error('The official addresses could not be loaded:', err))
    return () => {
      cancelled = true
    }
  }, [isWanted])
  return sources
}
