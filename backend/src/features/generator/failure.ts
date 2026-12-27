/** Why a Full document run failed, and the sentence the admin sees. The key is never put in a message. */
import { ClaudeLimitError, claudeFailure } from '../evidence/claudeCall.js'

export type FailureReason = 'credit' | 'rate' | 'declined' | 'cut_short' | 'unreadable' | 'failed'

const MESSAGES: Record<FailureReason, string> = {
  credit: 'The Claude credit is used up. Top it up, then start again.',
  rate: 'Claude is busy (too many requests). Wait a few minutes, then start again.',
  declined: 'Claude declined to read this document.',
  cut_short: 'The document produced more items than one reply can hold, so the reply was cut short. Nothing was kept. Split the PDF and run each part.',
  unreadable: 'Claude replied, but not with a checklist that could be read. Start again.',
  failed: 'Claude could not be reached. Try again later.',
}

/** A failed run. The message is the sentence the admin sees. */
export class WholeDocumentError extends Error {
  readonly reason: FailureReason

  constructor(reason: FailureReason) {
    super(MESSAGES[reason])
    this.name = 'WholeDocumentError'
    this.reason = reason
  }
}

/** Any error from a Claude request, as a failed run with a plain reason. */
export function toFailure(err: unknown): WholeDocumentError {
  if (err instanceof WholeDocumentError) return err
  const reported = claudeFailure(err)
  if (reported instanceof ClaudeLimitError) return new WholeDocumentError(reported.reason)
  return new WholeDocumentError('failed')
}
