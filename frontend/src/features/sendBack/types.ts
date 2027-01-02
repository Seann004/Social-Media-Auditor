/** One question sent back to one auditor. Open until that auditor submits again; then it stays as history. */
export interface SendBackRow {
  id: string
  projectId: string
  itemId: string
  userId: string
  sentBy: string
  note: string
  sentAt: string
  answeredAt: string | null
  /** The auditor's answer when it was sent back; null when they had none saved (and on notes sent before this was kept). */
  answerWhenSent: string | null
}

/** A question the head auditor marks to send back, with the note the auditor will read. */
export interface SendBackRequest {
  itemId: string
  note: string
}

/** The longest note the server takes. */
export const MAX_NOTE = 1000
