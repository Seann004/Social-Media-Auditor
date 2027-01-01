import { useState } from 'react'
import { sendQuestionsBack } from './api'

/** The questions the head auditor marked to send back, kept only in the open page until they are sent. */
export function useSendBackMarks(projectId: string, onSent: () => Promise<unknown>) {
  const [marks, setMarks] = useState<ReadonlyMap<string, string>>(new Map())
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const onMark = (itemId: string, note: string): void => { setMarks((now) => new Map(now).set(itemId, note)); setError(null) }
  const onUnmark = (itemId: string): void => setMarks((now) => new Map([...now].filter(([id]) => id !== itemId)))
  const clear = (): void => { setMarks(new Map()); setError(null) }

  async function send(): Promise<void> {
    setSending(true)
    setError(null)
    try {
      await sendQuestionsBack(projectId, [...marks].map(([itemId, note]) => ({ itemId, note })))
      setMarks(new Map())
      await onSent()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The questions were not sent back. Please try again.')
    } finally {
      setSending(false)
    }
  }

  return { marks, sending, error, send, clear, forForm: { noteOf: (itemId: string) => marks.get(itemId), onMark, onUnmark } }
}
