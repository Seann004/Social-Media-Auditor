import { useState } from 'react'
import { checkConnection, sentenceOf } from './api'

export interface ConnectionAnswer {
  accountId: string
  state: 'checking' | 'told' | 'failed'
  text: string
}

export interface UseConnectionCheckResult {
  /** What there is to say about the account that was checked last; null when its row says it already. */
  answer: ConnectionAnswer | null
  checking: boolean
  check(accountId: string): Promise<void>
  /** Forgets the answer, because something was changed since. */
  clear(): void
}

/** "Check again": asks the server whether an account's kept sign-in still works. `onChecked` loads the accounts again. */
export function useConnectionCheck(projectId: string, onChecked: () => void | Promise<void>): UseConnectionCheckResult {
  const [answer, setAnswer] = useState<ConnectionAnswer | null>(null)

  async function ask(accountId: string): Promise<ConnectionAnswer | null> {
    try {
      const { account, note } = await checkConnection(projectId, accountId)
      // An account that needs reconnecting says why itself.
      return account.connection === 'needs_reconnect' ? null : { accountId, state: 'told', text: note ?? 'Still signed in.' }
    } catch (err) {
      return { accountId, state: 'failed', text: sentenceOf(err) }
    }
  }

  async function check(accountId: string): Promise<void> {
    setAnswer({ accountId, state: 'checking', text: 'Checking the sign-in…' })
    const next = await ask(accountId)
    // Also after a refusal: the server may know more by now than this page shows.
    await onChecked()
    setAnswer(next)
  }

  return { answer, checking: answer?.state === 'checking', check, clear: () => setAnswer(null) }
}
