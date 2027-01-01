import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchAuditorResults } from './api'
import type { AuditorResults } from './types'

export function useAuditorResults(projectId: string) {
  const [results, setResults] = useState<AuditorResults | null>(null)
  const [error, setError] = useState<string | null>(null)
  const generation = useRef(0)

  const load = useCallback(async () => {
    const mine = ++generation.current
    setError(null)
    try {
      const loaded = await fetchAuditorResults(projectId)
      if (mine === generation.current) setResults(loaded)
    } catch (err) {
      if (mine === generation.current) setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.')
    }
  }, [projectId])

  useEffect(() => {
    void load()
    return () => { generation.current++ }
  }, [load])

  return { results, error, reload: load }
}
