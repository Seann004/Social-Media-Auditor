import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fetchSendBacks } from './api'
import type { SendBackRow } from './types'

const NONE: SendBackRow[] = []

/** The send-backs of a project that the signed-in person may read: all of them for its head auditor, their own for an auditor. */
export function useSendBacks(projectId: string | undefined) {
  const [rows, setRows] = useState<SendBackRow[]>(NONE)
  const [error, setError] = useState<string | null>(null)
  const generation = useRef(0)

  const reload = useCallback(async () => {
    if (!projectId) return
    const mine = ++generation.current
    setError(null)
    try {
      const loaded = await fetchSendBacks(projectId)
      if (mine === generation.current) setRows(loaded)
    } catch (err) {
      if (mine === generation.current) setError(err instanceof Error ? err.message : 'The questions sent back could not be loaded.')
    }
  }, [projectId])

  useEffect(() => {
    void reload()
    return () => { generation.current++ }
  }, [reload])

  const byItem = useMemo(() => {
    const map = new Map<string, SendBackRow[]>()
    for (const row of rows) map.set(row.itemId, [...(map.get(row.itemId) ?? []), row])
    return map
  }, [rows])
  const open = useMemo(() => rows.filter((r) => r.answeredAt === null), [rows])

  return { rows, byItem, open, error, reload }
}
