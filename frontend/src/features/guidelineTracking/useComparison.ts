import { useCallback, useEffect, useRef, useState } from 'react'
import { compareVersions, explainChanges, messageOf } from './api'
import type { VersionComparison } from './types'

export interface Explaining {
  busy: boolean
  /** Why some changes are still not explained. */
  problem: string | null
}

const IDLE: Explaining = { busy: false, problem: null }

export function useComparison(guidelineId: string, from: string, to: string) {
  const [comparison, setComparison] = useState<VersionComparison | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [explaining, setExplaining] = useState<Explaining>(IDLE)
  const isOpen = useRef(true)

  useEffect(() => {
    isOpen.current = true
    const controller = new AbortController()
    setComparison(null)
    setError(null)
    compareVersions(guidelineId, from, to, controller.signal)
      .then((done) => !controller.signal.aborted && setComparison(done))
      .catch((err: unknown) => !controller.signal.aborted && setError(messageOf(err)))
    return () => {
      isOpen.current = false
      controller.abort()
    }
  }, [guidelineId, from, to, attempt])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])

  /**
   * Asks AI what the changes mean that are still open, a part at a time until none is left or no more answers come.
   * The answers are saved on the server for everyone.
   */
  const explain = useCallback(async () => {
    setExplaining({ busy: true, problem: null })
    try {
      for (let left = Infinity; ;) {
        const { problem, ...explained } = await explainChanges(guidelineId, from, to)
        if (!isOpen.current) return
        setComparison(explained)
        if (problem !== null || explained.unjudged === 0 || explained.unjudged >= left) return setExplaining({ busy: false, problem })
        left = explained.unjudged
      }
    } catch (err) {
      if (isOpen.current) setExplaining({ busy: false, problem: messageOf(err) })
    }
  }, [guidelineId, from, to])

  return { comparison, error, retry, explaining, explain }
}
