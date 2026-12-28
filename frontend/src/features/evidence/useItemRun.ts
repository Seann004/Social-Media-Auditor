import { useEffect, useMemo, useState } from 'react'
import { sentenceOf } from './api'
import type { PickItem } from './appState'
import type { RunStatus, RunView } from './types'

/** Statuses of a run that is still going. */
export const ACTIVE_STATUSES: readonly RunStatus[] = ['queued', 'capturing', 'assessing']

export const isRunActive = (run: RunView | null): boolean => run !== null && ACTIVE_STATUSES.includes(run.status)

interface Options {
  items: PickItem[]
  run: RunView | null
  startRun(itemIds: string[]): Promise<unknown>
  /** Called after a run was started (or refused as already running), to reload the panel. */
  onStarted(): void | Promise<void>
}

export interface UseItemRunResult {
  setChosen(next: Set<string>): void
  /** Picked ids in checklist order; items that left the checklist are dropped. */
  pickedIds: string[]
  picked: ReadonlySet<string>
  busy: boolean
  message: string | null
  running: boolean
  /** True when the run was started. */
  start(): Promise<boolean>
}

/** Picked items, the busy and message state, and the start call shared by the App and Repo sections. */
export function useItemRun({ items, run, startRun, onStarted }: Options): UseItemRunResult {
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const pickedIds = useMemo(() => items.filter((i) => chosen.has(i.id)).map((i) => i.id), [items, chosen])
  const picked = useMemo(() => new Set(pickedIds), [pickedIds])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const running = isRunActive(run)

  // Refused because a run was going already: the page shows that run, so there is nothing left to say.
  useEffect(() => {
    if (running) setMessage(null)
  }, [running])

  async function start(): Promise<boolean> {
    setBusy(true)
    setMessage(null)
    let isStarted = false
    try {
      await startRun(pickedIds)
      isStarted = true
    } catch (err) {
      setMessage(sentenceOf(err))
    }
    try {
      await onStarted()
    } finally {
      setBusy(false)
    }
    return isStarted
  }

  return { setChosen, pickedIds, picked, busy, message, running, start }
}
