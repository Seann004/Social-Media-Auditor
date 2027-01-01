import type { SendBackRow } from './types.js'

export type NewSendBack = Omit<SendBackRow, 'id' | 'answeredAt'>

/** An auditor's saved answer on a question. */
export interface AnswerNow {
  itemId: string
  userId: string
  result: string
}

export interface SendBackRepository {
  /** The answers saved now on these questions of the project. */
  answersNow(projectId: string, itemIds: readonly string[]): Promise<AnswerNow[]>
  /** Adds the notes; an earlier open note on the same question and auditor stays. */
  saveOpen(rows: readonly NewSendBack[]): Promise<void>
  /** Open and answered ones, oldest first: of one auditor, or of everyone when none is named. */
  list(projectId: string, userId?: string): Promise<SendBackRow[]>
  /** Closes the auditor's open send-backs in the project. */
  markAnswered(projectId: string, userId: string, at: string): Promise<void>
}

export interface ProjectInfo {
  title: string
  headAuditorId: string | null
  submissionStatus: string
}

export interface ProjectGate {
  info(projectId: string): Promise<ProjectInfo | null>
  /** Takes an audit that is in review out of it, so that its auditors can change their answers. Leaves any other audit alone. */
  reopen(projectId: string): Promise<void>
}

/** Something about a send-back that the person can put right. `status` is the answer's HTTP status. */
export class SendBackError extends Error {
  constructor(message: string, readonly status: 400 | 403 | 404 | 409) {
    super(message)
    this.name = 'SendBackError'
  }
}
