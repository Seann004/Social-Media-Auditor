import { useCallback, useEffect, useRef, useState } from 'react'
import { messageOf } from '../guidelineTracking/api'
import { fetchNotifications, markRead } from './api'
import type { NoticeList } from './types'

const EVERY_MS = 60_000

/** The signed-in person's notices, looked up again every minute while the page is in view. */
export function useNotifications() {
  const [list, setList] = useState<NoticeList | null>(null)
  const [error, setError] = useState<string | null>(null)
  const latest = useRef(0)

  /** Answers can arrive out of order: only the newest question counts. */
  const ask = useCallback(async (question: () => Promise<NoticeList>) => {
    const turn = (latest.current += 1)
    try {
      const answer = await question()
      if (turn !== latest.current) return
      setList(answer)
      setError(null)
    } catch (err) {
      if (turn === latest.current) setError(messageOf(err))
    }
  }, [])

  const refresh = useCallback(() => ask(fetchNotifications), [ask])
  const read = useCallback((which: 'all' | readonly string[]) => ask(() => markRead(which)), [ask])

  useEffect(() => {
    const look = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    look()
    const timer = setInterval(look, EVERY_MS)
    window.addEventListener('focus', look)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', look)
      // An answer that arrives later is for a page that is gone.
      latest.current += 1
    }
  }, [refresh])

  return { list, error, refresh, read }
}
