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
  /** The auditor's answer on the question when it was sent back; null when they had none saved. */
  answerWhenSent: string | null
}

/** A question the head auditor sends back, with the note the auditor reads on it. */
export interface SendBackRequest {
  itemId: string
  note: string
}

/** Who is asking to read the send-backs of a project. */
export interface SendBackViewer {
  userId: string
  isHead: boolean
}
