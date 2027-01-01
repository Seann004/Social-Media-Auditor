/** What one auditor did of a project. */
export interface AuditorSummary {
  userId: string
  name: string
  /** False for someone who was removed: their answers are kept, and no longer count. */
  onProject: boolean
  assigned: number
  done: number
  compliant: number
  partially: number
  nonCompliant: number
  notApplicable: number
  flagged: number
  /** Null without an answer to score. */
  score: number | null
  /** Agreement with the others on the items they share. Null without such items. */
  kappa: number | null
  sharedItems: number
  status: 'not_started' | 'in_progress' | 'submitted'
}

export interface AuditorResults {
  auditors: AuditorSummary[]
  /** Answers from before the AI only suggested. They are nobody's. */
  filledByAi: number
}

export interface Picture {
  url: string
  name: string
}
